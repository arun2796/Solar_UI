import { meta } from '../db'
import { api } from './api'
import { DEFAULT_MATH_SETTINGS, mathSettingsFromApi, type MathSettings } from './surveyMath'

// The survey settings the admin sets in the website (Settings > Site survey): calculation assumptions and the
// suggested photos per site type. Kept on the phone so everything works offline with the last known values;
// refreshed whenever the survey sync runs online. A refresh never changes a recommendation someone entered: it only
// changes the estimate shown behind "Show estimate".
const KEY = 'survey_settings'
let raw: Record<string, string> = {}
let current: MathSettings = DEFAULT_MATH_SETTINGS
let loaded = false

function apply(r: Record<string, string>) { raw = r; current = mathSettingsFromApi(r) }

function ensureLoaded() {
  if (loaded) return
  loaded = true
  void meta.get(KEY).then(v => { if (v) apply(JSON.parse(v)) }).catch(() => {})
}

/** Calculation assumptions (generation per kW per day, sq ft per kW, days…) for the estimate. */
export function currentMathSettings(): MathSettings {
  ensureLoaded()
  return current
}

/** Admin tariff for a category (₹/unit), shown only as a hint next to the category; never used unless typed in. */
export function categoryTariffHint(category: string | null | undefined): number | null {
  ensureLoaded()
  // The setting keys keep their old names, so rates already saved and older app versions keep working.
  const key = ({
    LA1A: 'tariff_lt1', LA1D: 'tariff_lt2', LM51: 'tariff_lt3', HT1: 'tariff_ht',
    'LT-1': 'tariff_lt1', 'LT-2': 'tariff_lt2', 'LT-3': 'tariff_lt3', HT: 'tariff_ht',
  } as Record<string, string>)[category ?? '']
  const v = key ? Number(raw[key]) : NaN
  return Number.isFinite(v) && v > 0 ? v : null
}

/** Photo tags of the form: eb_bill, roof, shadow, panel_mdb, eb_meter, id_proof. Same names as the API. */
export const PHOTO_LABELS: Record<string, string> = {
  eb_bill: 'EB bill', roof: 'Roof', shadow: 'Shadow areas', panel_mdb: 'Main panel / MDB', eb_meter: 'EB meter', id_proof: 'ID proof',
}
const DEFAULT_SUGGESTED: Record<string, string[]> = {
  independent_house: ['eb_bill', 'roof', 'panel_mdb', 'eb_meter'],
  gated_community: ['eb_bill', 'roof', 'panel_mdb', 'eb_meter'],
  commercial: ['eb_bill', 'roof', 'panel_mdb', 'eb_meter'],
  industrial: ['eb_bill', 'roof', 'panel_mdb', 'eb_meter'],
  maintenance: ['roof', 'panel_mdb'],
}

/**
 * Suggested photos for this site type (admin setting mandatory_photos_<siteType>; the key keeps its old name).
 * A checklist only: no photo is ever required to finish a survey.
 */
export function suggestedPhotos(siteType: string | null | undefined): string[] {
  ensureLoaded()
  const type = siteType || 'commercial'
  const setting = raw[`mandatory_photos_${type}`]
  if (setting != null) return setting.split(',').map(t => t.trim()).filter(t => t in PHOTO_LABELS)
  return DEFAULT_SUGGESTED[type] ?? DEFAULT_SUGGESTED.commercial
}

/** Fetches the admin settings; on failure (offline) keeps the cached ones. */
export async function refreshSurveySettings(): Promise<void> {
  try {
    const r = await api.surveys.settings()
    apply(r)
    loaded = true
    await meta.set(KEY, JSON.stringify(r))
  } catch {
    /* offline: keep the cached values */
  }
}
