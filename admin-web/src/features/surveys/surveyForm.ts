// The admin "Edit survey" form <-> the API's survey JSON (data sections + overrides). Pure (no React) so it is unit-tested:
// surveyForm.test.mts (npm test).
//
// Rules (client UAT, December 2026):
// - nothing is invented: a blank input is null, an unanswered select stays null, 0 and "NO" are real answers;
// - only what the form holds is written; every other key of the stored survey is kept as it was, and a field the
//   person did not touch keeps its stored value exactly (so editing a phone number changes nothing else);
// - every save is form version 2: the one recommended capacity, the panel count and the monthly savings live in the
//   overrides (the server copies them into section 6 / section 9);
// - Shadow observed = NO means the shade % and shade sources do not apply and are not sent;
// - a survey saved by an older version opens without the old defaults nobody entered (550 Wp panel, the old editor's
//   4 hours of sunlight): they show blank and are saved blank (surveyMath.ts legacyFillers).
import { FORM_VERSION, initialRecommendedKw, withoutLegacyFillers, type MathData } from '../../lib/surveyMath.ts'
import { mergeSurvey, sameValue, SURVEY_LABELS, type MergeConflict } from '../../lib/surveyMerge.ts'

type Kind = 'str' | 'num' | 'int' | 'list' | 'bool' | 'date'
interface FieldDef { key: string; kind: Kind; label: string; always?: boolean; min?: number; max?: number; minExclusive?: boolean }

/**
 * Every input of the edit form. key = where it is stored ("section4.shadowAreaPercent" -> data.section4.shadowAreaPercent,
 * "overrides.x" -> overrides.x). always = written on every save (values shown from a fallback, e.g. the top-level
 * customer name, must be stored where the form says they are).
 */
const FIELD_DEFS = [
  { key: 'section0.customerName', kind: 'str', label: 'Customer name', always: true },
  { key: 'section0.siteAddress', kind: 'str', label: 'Site address', always: true },
  { key: 'section0.siteType', kind: 'str', label: 'Site type', always: true },
  { key: 'section0.dateOfVisit', kind: 'date', label: 'Visit date' },
  { key: 'section1.contactPerson', kind: 'str', label: 'Contact person' },
  { key: 'section1.phone', kind: 'str', label: 'Phone' },
  { key: 'section1.email', kind: 'str', label: 'Email' },
  { key: 'section1.customerType', kind: 'str', label: 'Customer classification' },
  { key: 'section1.designation', kind: 'str', label: 'Designation' },
  { key: 'section2.ebServiceNumbers', kind: 'list', label: 'EB service numbers' },
  { key: 'section2.sanctionedLoadKw', kind: 'num', label: 'Sanctioned load (kW)', min: 0 },
  { key: 'section2.contractDemandKva', kind: 'num', label: 'Contract demand (kVA)', min: 0 },
  { key: 'section2.phaseType', kind: 'str', label: 'Phase connection' },
  { key: 'section2.monthlyBillRs', kind: 'num', label: 'Monthly bill (₹)', min: 0 },
  { key: 'section2.tariffCategory', kind: 'str', label: 'Tariff category' },
  { key: 'section2.tariffRateRsPerUnit', kind: 'num', label: 'Tariff rate (₹/unit)', min: 0 },
  { key: 'section2.netMeteringAvailable', kind: 'str', label: 'Net metering available' },
  { key: 'section2.units24Months', kind: 'num', label: 'Units, last 24 months', min: 0 },
  { key: 'section2.amountPaid24Months', kind: 'num', label: 'Amount paid, last 24 months (₹)', min: 0 },
  { key: 'section3.installationType', kind: 'str', label: 'Installation / roof type' },
  { key: 'section3.lengthFt', kind: 'num', label: 'Length (ft)', min: 0 },
  { key: 'section3.widthFt', kind: 'num', label: 'Width (ft)', min: 0 },
  { key: 'section3.availableAreaSqft', kind: 'num', label: 'Available area (sq ft)', min: 0 },
  { key: 'section3.roofCondition', kind: 'str', label: 'Roof condition' },
  { key: 'section3.orientation', kind: 'str', label: 'Roof orientation' },
  { key: 'section3.tilt', kind: 'str', label: 'Roof tilt type' },
  { key: 'section3.tiltAngleDeg', kind: 'num', label: 'Tilt angle (degrees)', min: 0, max: 90 },
  { key: 'section3.waterproofingStatus', kind: 'str', label: 'Waterproofing status' },
  { key: 'section3.materialAccess', kind: 'str', label: 'Material access' },
  { key: 'section4.shadowObserved', kind: 'str', label: 'Shadow observed' },
  { key: 'section4.shadowAreaPercent', kind: 'num', label: 'Shadow area (%)', min: 0, max: 100 },
  { key: 'section4.totalShadowFreeSunHours', kind: 'num', label: 'Measured shadow-free sunlight (hours)', min: 0, max: 24 },
  { key: 'section4.shadowSources', kind: 'str', label: 'Shadow sources' },
  { key: 'section5.mdbLocation', kind: 'str', label: 'MDB location' },
  { key: 'section5.roofToInverterDistanceM', kind: 'num', label: 'Roof to inverter distance (m)', min: 0 },
  { key: 'section5.inverterSpaceAvailable', kind: 'str', label: 'Inverter space' },
  { key: 'section5.earthingPointsAvailable', kind: 'str', label: 'Earthing points' },
  { key: 'section5.wifiAvailable', kind: 'str', label: 'WiFi / internet available' },
  { key: 'section5.acdbLocation', kind: 'str', label: 'ACDB location' },
  { key: 'section6.mountingStructureType', kind: 'str', label: 'Mounting structure' },
  { key: 'section6.cableRouteFeasible', kind: 'str', label: 'Cable route feasible' },
  { key: 'section6.structuralReinforcementNeeded', kind: 'str', label: 'Structural reinforcement needed' },
  { key: 'section8.generalObservations', kind: 'str', label: 'General observations' },
  { key: 'section8.specialRequirements', kind: 'str', label: 'Special requirements' },
  { key: 'section8.risks', kind: 'str', label: 'Risks' },
  { key: 'section8.customerRepName', kind: 'str', label: 'Customer representative', always: true },
  { key: 'section9.verdict', kind: 'str', label: 'Verdict', always: true },
  { key: 'section9.recommendationNote', kind: 'str', label: 'Recommendation note' },
  { key: 'section9.conditions', kind: 'str', label: 'Conditions' },
  { key: 'section9.panelWp', kind: 'num', label: 'Panel rating (Wp)', min: 0, minExclusive: true, max: 2000 },
  { key: 'section9.panelTechnology', kind: 'str', label: 'Panel technology' },
  { key: 'section9.includeFinancials', kind: 'bool', label: 'Include savings estimates in the PDF' },
  { key: 'overrides.overrideSystemSizeKw', kind: 'num', label: 'Recommended capacity (kW)', always: true, min: 0, minExclusive: true },
  { key: 'overrides.overrideNumberOfPanels', kind: 'int', label: 'Number of panels', always: true, min: 0, minExclusive: true },
  { key: 'overrides.overrideMonthlySavingsRs', kind: 'num', label: 'Monthly savings (₹)', always: true, min: 0 },
  { key: 'overrides.overrideReason', kind: 'str', label: 'Reason / note', always: true },
] as const satisfies readonly FieldDef[]

type Defs = (typeof FIELD_DEFS)[number]
export type FormKey = Defs['key']
/** The form's values: text exactly as typed (numbers too), and one checkbox. */
export type SurveyForm = { [D in Defs as D['key']]: D['kind'] extends 'bool' ? boolean : string }

/** The parts of a survey the form reads (SurveyDetail fits). */
export interface SurveyLike {
  data?: Record<string, any> | null
  overrides?: Record<string, any> | null
  calculations?: { recommendedSystemSizeKw?: number | null } | null
  customerName?: string | null
  siteAddress?: string | null
  siteType?: string | null
  verdict?: string | null
  customerRepName?: string | null
}

export interface SurveyPayload { data: Record<string, any>; overrides: Record<string, any> | null }

const DEFS: readonly FieldDef[] = FIELD_DEFS
/** Readable names for every form field and the shared survey labels (conflicts, validation, notices). */
export const FORM_LABELS: Record<string, string> = {
  ...SURVEY_LABELS,
  ...Object.fromEntries(DEFS.map(d => [d.key, d.label])),
}

const split = (key: string) => { const i = key.indexOf('.'); return [key.slice(0, i), key.slice(i + 1)] as const }

function rawOf(s: SurveyLike, key: string): unknown {
  const [section, field] = split(key)
  const holder = section === 'overrides' ? s.overrides : s.data?.[section]
  return holder && typeof holder === 'object' ? (holder as Record<string, unknown>)[field] : undefined
}

function toText(v: unknown, kind: Kind): string | boolean {
  if (kind === 'bool') return v === true
  if (v === null || v === undefined) return ''
  if (kind === 'list') return Array.isArray(v) ? v.join(', ') : String(v)
  if (kind === 'date') return String(v).slice(0, 10)
  return String(v)
}

/** The survey with a legacy survey's old defaults blanked (see the rules at the top). */
function withoutOldDefaults(s: SurveyLike): SurveyLike {
  const data = withoutLegacyFillers(s.data as MathData | null | undefined)
  return data === s.data ? s : { ...s, data: data as SurveyLike['data'] }
}

/** The form as it opens for a survey: stored values only, blanks stay blank. */
export function formFromSurvey(survey: SurveyLike): SurveyForm {
  const s = withoutOldDefaults(survey)
  const out: Record<string, string | boolean> = {}
  for (const d of DEFS) out[d.key] = toText(rawOf(s, d.key), d.kind)
  const blank = (k: string) => out[k] === ''
  // values older screens kept outside the data sections
  if (blank('section0.customerName')) out['section0.customerName'] = s.customerName ?? ''
  if (blank('section0.siteAddress')) out['section0.siteAddress'] = s.siteAddress ?? ''
  if (blank('section0.siteType')) out['section0.siteType'] = s.siteType ?? ''
  if (blank('section8.customerRepName')) out['section8.customerRepName'] = s.customerRepName ?? ''
  if (blank('section9.verdict')) out['section9.verdict'] = s.verdict ?? ''
  // the one capacity field: whatever recommendation an earlier version stored, so opening and saving never loses it
  const kw = initialRecommendedKw(s as Parameters<typeof initialRecommendedKw>[0])
  out['overrides.overrideSystemSizeKw'] = kw == null ? '' : String(kw)
  return out as SurveyForm
}

/** A typed value as stored: blank -> null (dates: left out, the API needs a real date). Invalid numbers -> null. */
export function parseValue(text: string | boolean, kind: Kind): unknown {
  if (kind === 'bool') return text === true
  const t = String(text ?? '').trim()
  if (kind === 'list') { const l = t.split(/[,\n]/).map(x => x.trim()).filter(Boolean); return l.length ? l : null }
  if (t === '') return kind === 'date' ? undefined : null
  if (kind === 'num' || kind === 'int') { const n = Number(t); return Number.isFinite(n) ? n : null }
  return t
}

const isNo = (v: unknown) => typeof v === 'string' && v.trim().toUpperCase() === 'NO'

/** What Save sends: the stored survey with the form's values written into it. */
export function buildSurveyPayload(stored: SurveyLike, form: SurveyForm): SurveyPayload {
  const origin = withoutOldDefaults(stored)
  const initial = formFromSurvey(origin) as Record<string, string | boolean>
  const values = form as Record<string, string | boolean>
  const data: Record<string, any> = { ...(origin.data ?? {}) }
  const overrides: Record<string, any> = { ...(origin.overrides ?? {}) }

  for (const d of DEFS) {
    const touched = d.always || values[d.key] !== initial[d.key]
    if (!touched) continue                                    // untouched: the stored value stays exactly as it was
    const value = parseValue(values[d.key], d.kind)
    if (value === undefined) continue
    const raw = rawOf(origin, d.key)
    const [section, field] = split(d.key)
    if (section === 'overrides') { overrides[field] = value; continue }
    if (sameValue(value, raw) && !(typeof raw === 'string' && raw !== value)) continue   // same value: keep it as stored
    data[section] = { ...(data[section] ?? {}), [field]: value }
  }

  // Shadow observed = NO: shade % and sources do not apply, so they are not sent.
  const s4 = data.section4
  if (s4 && isNo(s4.shadowObserved) && (s4.shadowAreaPercent != null || s4.shadowSources != null))
    data.section4 = { ...s4, shadowAreaPercent: null, shadowSources: null }

  data.formVersion = FORM_VERSION
  const anyOverride = ['overrideSystemSizeKw', 'overrideNumberOfPanels', 'overrideMonthlySavingsRs', 'overrideReason'].some(k => overrides[k] != null && overrides[k] !== '')
  return { data, overrides: anyOverride ? overrides : null }
}

/** Problems that stop Save (the server would refuse them too). Warnings never stop Save. */
export function validateSurveyForm(form: SurveyForm): string[] {
  const values = form as Record<string, string | boolean>
  const errors: string[] = []
  if (!String(values['section0.customerName'] ?? '').trim()) errors.push('Customer name is required.')
  if (!String(values['section0.siteAddress'] ?? '').trim()) errors.push('Site address is required.')
  for (const d of DEFS) {
    if (d.kind !== 'num' && d.kind !== 'int') continue
    const t = String(values[d.key] ?? '').trim()
    if (t === '') continue
    const n = Number(t)
    if (!Number.isFinite(n)) { errors.push(`${d.label}: enter a number.`); continue }
    if (d.kind === 'int' && !Number.isInteger(n)) errors.push(`${d.label}: enter a whole number.`)
    if (d.min != null && (d.minExclusive ? n <= d.min : n < d.min)) errors.push(`${d.label}: must be ${d.minExclusive ? 'more than' : 'at least'} ${d.min}.`)
    if (d.max != null && n > d.max) errors.push(`${d.label}: must be at most ${d.max}.`)
  }
  return errors
}

/** Labels for a path such as "data.section9.panelWp" or "overrides.overrideMonthlySavingsRs". */
export function labelForPath(path: string): string {
  const key = path.replace(/^data\./, '')
  return FORM_LABELS[key] ?? FORM_LABELS[path] ?? key.split('.').pop()!.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())
}

/** Copies the server writes itself from the overrides on every form-version-2 save: never a conflict, never news. */
const SERVER_WRITTEN = new Set([
  'data.formVersion',
  'data.section6.feasibilityRecommendedCapacityKw',
  'data.section9.systemSizeKw',
  'data.section9.numberOfPanels',
  'data.section9.monthlySavingsRs',
  'data.section9.annualSavingsRs',
])

export interface SaveMerge {
  merged: SurveyPayload
  conflicts: MergeConflict[]
  /** Readable names of the fields taken from the newer copy (no duplicates). */
  takenFromTheirs: string[]
}

/**
 * After "Survey was modified elsewhere": base = the server copy this edit started from, mine = what Save tried to send,
 * theirs = the newest server copy. Conflicts carry the form's labels.
 */
export function mergeForSave(base: SurveyPayload | null, mine: SurveyPayload, theirs: SurveyPayload): SaveMerge {
  const norm = (p: SurveyPayload | null) => p && { data: p.data ?? {}, overrides: p.overrides ?? null }
  const r = mergeSurvey(norm(base), norm(mine)!, norm(theirs)!, {}, FORM_LABELS)
  const conflicts = r.conflicts.filter(c => !SERVER_WRITTEN.has(c.path)).map(c => ({ ...c, label: labelForPath(c.path) }))
  const taken = [...new Set(r.takenFromTheirs.filter(p => !SERVER_WRITTEN.has(p)).map(labelForPath))]
  return { merged: r.merged as SurveyPayload, conflicts, takenFromTheirs: taken }
}

/** A stored value for the conflict list: blank, Yes/No, lists, numbers with Indian grouping. */
export function displayValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '(blank)'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'number') return v.toLocaleString('en-IN', { maximumFractionDigits: 2 })
  if (Array.isArray(v)) return v.length ? v.map(x => String(x)).join(', ') : '(blank)'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** ₹ with Indian digit grouping: 720000 -> "₹7,20,000". */
export const rupees = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
