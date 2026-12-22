// Site survey numbers. KEEP IDENTICAL: mobile/src/lib/surveyMath.ts and admin-web/src/lib/surveyMath.ts (a test fails
// when they differ). Mirrors the API's SurveyCalculator.cs: same formulas, same rounding (2 decimals, halves away from
// zero), same warnings. Tests: surveyMath.test.mts here and SurveyCalculatorTests.cs in the API.
//
// Works on the API's survey shape (data sections + overrides). null always means "not entered" and is never replaced by
// a default; 0 is a real value.

export const FORM_VERSION = 2
export const SHADE_WARNING_PERCENT = 30
export const MIN_SHADOW_FREE_SUN_HOURS = 6
/** Panel ratings offered when a panel is chosen; 620 Wp is the suggestion. Any other positive Wp may be typed. */
export const PANEL_WP_OPTIONS = [610, 620, 720] as const
export const SUGGESTED_PANEL_WP = 620

export interface MathSettings {
  generationPerKwPerDay: number   // generation_per_kw_per_day
  areaPerKwSqft: number           // area_per_kw_sqft
  daysIn24Months: number          // days_in_24_months
  daysInMonth: number             // days_in_month
  cableBufferMultiplier: number   // cable_buffer_multiplier
  defaultPanelWp: number          // default_panel_wp (kept for the settings page; the numbers never assume a rating)
}

export const DEFAULT_MATH_SETTINGS: MathSettings = {
  generationPerKwPerDay: 4, areaPerKwSqft: 50, daysIn24Months: 730, daysInMonth: 30, cableBufferMultiplier: 1.2, defaultPanelWp: 550,
}

const SETTING_KEYS: Record<keyof MathSettings, string> = {
  generationPerKwPerDay: 'generation_per_kw_per_day', areaPerKwSqft: 'area_per_kw_sqft', daysIn24Months: 'days_in_24_months',
  daysInMonth: 'days_in_month', cableBufferMultiplier: 'cable_buffer_multiplier', defaultPanelWp: 'default_panel_wp',
}

/** Admin settings (GET /surveys/settings). Missing, non-numeric or non-positive values keep the default, like the API. */
export function mathSettingsFromApi(raw: Record<string, string | number> | null | undefined): MathSettings {
  const out = { ...DEFAULT_MATH_SETTINGS }
  for (const k of Object.keys(SETTING_KEYS) as (keyof MathSettings)[]) {
    const v = Number(raw?.[SETTING_KEYS[k]])
    if (Number.isFinite(v) && v > 0) out[k] = v
  }
  return out
}

// ---------------------------------------------------------------- API shapes (the fields the numbers use)

export interface MathData {
  formVersion?: number | null
  section2?: { units24Months?: number | null; tariffRateRsPerUnit?: number | null } | null
  section3?: { lengthFt?: number | null; widthFt?: number | null; availableAreaSqft?: number | null; obstructionAreasSqft?: number[] | null } | null
  section4?: {
    shadowObserved?: string | null; shadowAreaPercent?: number | null; totalShadowFreeSunHours?: number | null
    sunExposure8To10AmHours?: number | null; sunExposure10AmTo2PmHours?: number | null; sunExposure2To5PmHours?: number | null
  } | null
  section5?: { cableRouteLengthsM?: number[] | null } | null
  section6?: { feasibilityRecommendedCapacityKw?: number | null } | null
  section9?: { panelWp?: number | null; panelTechnology?: string | null } | null
}

export interface MathOverrides {
  overrideSystemSizeKw?: number | null
  overrideNumberOfPanels?: number | null
  overrideMonthlySavingsRs?: number | null
  overrideReason?: string | null
}

export interface SurveyMath {
  avgDailyUnits: number | null
  capacityByConsumptionKw: number | null
  grossAreaSqft: number | null
  totalObstructionAreaSqft: number
  netFreeAreaSqft: number | null
  capacityByRoofKw: number | null
  estimatedSystemSizeKw: number | null
  estimateBasis: 'consumption' | 'roof' | 'lower_of_both' | null
  recommendedSystemSizeKw: number | null
  recommendationSource: 'manual' | 'estimate' | 'pending'
  numberOfPanels: number | null
  panelCountSource: 'manual' | 'suggested' | null
  suggestedNumberOfPanels: number | null
  panelWpUsed: number | null
  panelTechnology: string | null
  actualArrayKwp: number | null
  arrayDifferenceKw: number | null
  unitsGeneratedPerMonth: number | null
  monthlySavingsRs: number | null
  annualSavingsRs: number | null
  savingsSource: 'manual' | 'estimate' | null
  tariffRateUsed: number | null
  totalCableLengthM: number
  isRoofShortfall: boolean
  isShadowRisk: boolean
  roofWarnings: string[]
  shadowWarnings: string[]
  suggestedVerdict: 'FEASIBLE' | 'CONDITIONAL' | 'NOT_FEASIBLE' | null
}

// ---------------------------------------------------------------- helpers

/** 2 decimals, halves away from zero (C# MidpointRounding.AwayFromZero); exact for decimal inputs such as 1.005. */
export function round2(v: number): number {
  if (!Number.isFinite(v)) return v
  const sign = v < 0 ? -1 : 1
  return sign * Number(Math.round(Number(`${Math.abs(v)}e2`)) + 'e-2')
}

/** Up to 2 decimals without trailing zeros: 133.63, 799.92, 30, 5.5 (the API's SurveyCalculator.Fmt). */
export function fmt(v: number): string {
  return String(round2(v))
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const positive = (v: number | null | undefined): number | null => (isNum(v) && v > 0 ? v : null)

/** ceil(kW × 1000 ÷ Wp) when both are known (800 kW at 620 Wp → 1,291). */
export function suggestedPanelCount(kw: number | null | undefined, wp: number | null | undefined): number | null {
  const k = positive(kw), w = positive(wp)
  return k != null && w != null ? Math.ceil(round2((k * 1000) / w * 1e6) / 1e6) : null
}

/** count × Wp ÷ 1000 (1,111 × 720 Wp → 799.92 kWp). */
export function arrayKwp(count: number | null | undefined, wp: number | null | undefined): number | null {
  const c = positive(count), w = positive(wp)
  return c != null && w != null ? round2((c * w) / 1000) : null
}

// ---------------------------------------------------------------- legacy surveys (saved before form version 2)

/** Older app versions sent this panel rating when none was chosen. On a legacy survey it means "not chosen". */
export const LEGACY_APP_PANEL_WP = 550
/** The website's editor before form version 2 filled a blank sunlight field with this many hours. */
export const LEGACY_EDITOR_SUN_HOURS = 4

export const isLegacySurvey = (data: MathData | null | undefined) => (data?.formVersion ?? 1) < FORM_VERSION

/**
 * Which stored values of a legacy survey are old defaults nobody entered: a 550 Wp panel rating, and a 4-hour sunlight
 * total that the per-window hours do not add up to. Form version 2 surveys have none.
 */
export function legacyFillers(data: MathData | null | undefined): { panelWp: boolean; sunHours: boolean } {
  if (!isLegacySurvey(data)) return { panelWp: false, sunHours: false }
  const s4 = data?.section4
  const windows = (s4?.sunExposure8To10AmHours ?? 0) + (s4?.sunExposure10AmTo2PmHours ?? 0) + (s4?.sunExposure2To5PmHours ?? 0)
  return {
    panelWp: data?.section9?.panelWp === LEGACY_APP_PANEL_WP,
    sunHours: s4?.totalShadowFreeSunHours === LEGACY_EDITOR_SUN_HOURS && round2(windows) !== LEGACY_EDITOR_SUN_HOURS,
  }
}

/** A copy of the survey data with the old defaults (see legacyFillers) blanked. */
export function withoutLegacyFillers<T extends MathData | null | undefined>(data: T): T {
  const f = legacyFillers(data)
  if (!data || (!f.panelWp && !f.sunHours)) return data
  const out = { ...data } as MathData
  if (f.panelWp) out.section9 = { ...out.section9, panelWp: null }
  if (f.sunHours) out.section4 = { ...out.section4, totalShadowFreeSunHours: null }
  return out as T
}

// ---------------------------------------------------------------- the calculation

/** The estimate only: consumption kW = (24-month units ÷ days) ÷ generation; roof kW = net sq ft ÷ sq ft per kW. */
export function estimateSurvey(data: MathData | null | undefined, settings: MathSettings = DEFAULT_MATH_SETTINGS) {
  const c = settings
  const s2 = data?.section2, s3 = data?.section3, s4 = data?.section4, s5 = data?.section5

  const units = s2?.units24Months
  const avgDailyUnits = isNum(units) ? round2(Math.max(0, units) / c.daysIn24Months) : null
  const capacityByConsumptionKw = avgDailyUnits != null ? round2(avgDailyUnits / c.generationPerKwPerDay) : null

  const grossAreaSqft = isNum(s3?.lengthFt) && isNum(s3?.widthFt) ? round2(Math.max(0, s3.lengthFt) * Math.max(0, s3.widthFt))
    : isNum(s3?.availableAreaSqft) ? round2(Math.max(0, s3.availableAreaSqft)) : null
  const totalObstructionAreaSqft = round2((s3?.obstructionAreasSqft ?? []).reduce((sum, a) => sum + (isNum(a) && a > 0 ? a : 0), 0))
  const netFreeAreaSqft = grossAreaSqft != null ? Math.max(0, round2(grossAreaSqft - totalObstructionAreaSqft)) : null
  const capacityByRoofKw = netFreeAreaSqft != null ? round2(netFreeAreaSqft / c.areaPerKwSqft) : null

  let estimatedSystemSizeKw: number | null = null
  let estimateBasis: SurveyMath['estimateBasis'] = null
  if (capacityByConsumptionKw != null && capacityByRoofKw != null) { estimatedSystemSizeKw = Math.min(capacityByConsumptionKw, capacityByRoofKw); estimateBasis = 'lower_of_both' }
  else if (capacityByConsumptionKw != null) { estimatedSystemSizeKw = capacityByConsumptionKw; estimateBasis = 'consumption' }
  else if (capacityByRoofKw != null) { estimatedSystemSizeKw = capacityByRoofKw; estimateBasis = 'roof' }

  const routes = (s5?.cableRouteLengthsM ?? []).reduce((sum, l) => sum + (isNum(l) && l > 0 ? l : 0), 0)
  const totalCableLengthM = round2(routes * c.cableBufferMultiplier)

  const roofWarnings: string[] = []
  if (capacityByConsumptionKw != null && capacityByRoofKw != null && capacityByRoofKw < capacityByConsumptionKw)
    roofWarnings.push(`Roof supports ${fmt(capacityByRoofKw)} kW (${fmt(netFreeAreaSqft ?? 0)} sq ft net usable), less than the ${fmt(capacityByConsumptionKw)} kW the bills need.`)

  const shadowWarnings: string[] = []
  const shadeActive = (s4?.shadowObserved ?? '').toUpperCase() !== 'NO'   // an explicit No means no shade values apply
  const pct = s4?.shadowAreaPercent
  if (shadeActive && isNum(pct) && pct > SHADE_WARNING_PERCENT)
    shadowWarnings.push(`Shade covers ${fmt(pct)}% of the area (above ${SHADE_WARNING_PERCENT}%).`)
  const sun = s4?.totalShadowFreeSunHours
  if (isNum(sun) && sun < MIN_SHADOW_FREE_SUN_HOURS)
    shadowWarnings.push(`Measured shadow-free sunlight is ${fmt(sun)} hours a day (below ${MIN_SHADOW_FREE_SUN_HOURS} hours).`)

  return {
    avgDailyUnits, capacityByConsumptionKw, grossAreaSqft, totalObstructionAreaSqft, netFreeAreaSqft, capacityByRoofKw,
    estimatedSystemSizeKw, estimateBasis, totalCableLengthM, roofWarnings, shadowWarnings,
  }
}

/** Every survey number, from the saved form and overrides (the API's SurveyCalculator.Resolve). */
export function resolveSurvey(raw: MathData | null | undefined, o: MathOverrides | null | undefined, settings: MathSettings = DEFAULT_MATH_SETTINGS): SurveyMath {
  const data = withoutLegacyFillers(raw)
  const est = estimateSurvey(data, settings)
  const legacy = isLegacySurvey(data)
  const s2 = data?.section2, s6 = data?.section6, s9 = data?.section9

  const manualKw = legacy ? positive(o?.overrideSystemSizeKw) ?? positive(s6?.feasibilityRecommendedCapacityKw) : positive(o?.overrideSystemSizeKw)
  const recommended = manualKw != null ? round2(manualKw) : legacy ? est.estimatedSystemSizeKw : null
  const recommendationSource: SurveyMath['recommendationSource'] = manualKw != null ? 'manual' : recommended != null ? 'estimate' : 'pending'

  const wp = positive(s9?.panelWp)                          // only a chosen rating; never assumed
  const suggested = suggestedPanelCount(recommended, wp)
  const manualPanels = positive(o?.overrideNumberOfPanels)
  const panels = manualPanels ?? suggested
  const actual = arrayKwp(panels, wp)
  const difference = actual != null && recommended != null ? round2(actual - recommended) : null

  const units = recommended != null && recommended > 0 ? round2(recommended * settings.generationPerKwPerDay * settings.daysInMonth) : null
  const tariff = positive(s2?.tariffRateRsPerUnit)
  let monthly: number | null = null
  let savingsSource: SurveyMath['savingsSource'] = null
  if (isNum(o?.overrideMonthlySavingsRs) && o.overrideMonthlySavingsRs >= 0) { monthly = round2(o.overrideMonthlySavingsRs); savingsSource = 'manual' }
  else if (units != null && tariff != null) { monthly = round2(units * tariff); savingsSource = 'estimate' }

  const roofWarnings = [...est.roofWarnings]
  if (manualKw != null && est.capacityByRoofKw != null && recommended != null && recommended > est.capacityByRoofKw)
    roofWarnings.push(`Recommended ${fmt(recommended)} kW is more than the roof supports: ${fmt(est.capacityByRoofKw)} kW from ${fmt(est.netFreeAreaSqft ?? 0)} sq ft net usable area.`)

  const basis = recommended ?? est.estimatedSystemSizeKw
  let suggestedVerdict: SurveyMath['suggestedVerdict'] = null
  if (basis != null)
    suggestedVerdict = basis <= 0 || (est.capacityByRoofKw != null && est.capacityByRoofKw <= 0) ? 'NOT_FEASIBLE'
      : roofWarnings.length > 0 || est.shadowWarnings.length > 0 ? 'CONDITIONAL' : 'FEASIBLE'

  const tech = s9?.panelTechnology?.trim()
  return {
    ...est,
    recommendedSystemSizeKw: recommended,
    recommendationSource,
    numberOfPanels: panels,
    panelCountSource: manualPanels != null ? 'manual' : suggested != null ? 'suggested' : null,
    suggestedNumberOfPanels: suggested,
    panelWpUsed: wp,
    panelTechnology: tech ? tech : null,
    actualArrayKwp: actual,
    arrayDifferenceKw: difference,
    unitsGeneratedPerMonth: units,
    monthlySavingsRs: monthly,
    annualSavingsRs: monthly != null ? round2(monthly * 12) : null,
    savingsSource,
    tariffRateUsed: tariff,
    roofWarnings,
    isRoofShortfall: roofWarnings.length > 0,
    isShadowRisk: est.shadowWarnings.length > 0,
    suggestedVerdict,
  }
}

/** How the estimate was worked out, in words, with the current settings (for "Show estimate"). */
export function explainEstimate(m: Pick<SurveyMath, 'avgDailyUnits' | 'capacityByConsumptionKw' | 'netFreeAreaSqft' | 'capacityByRoofKw' | 'estimatedSystemSizeKw' | 'estimateBasis'>,
  settings: MathSettings = DEFAULT_MATH_SETTINGS): string[] {
  const lines: string[] = []
  if (m.capacityByConsumptionKw != null)
    lines.push(`Bills: 24-month units ÷ ${fmt(settings.daysIn24Months)} days = ${fmt(m.avgDailyUnits ?? 0)} units/day; ÷ ${fmt(settings.generationPerKwPerDay)} units per kW per day = ${fmt(m.capacityByConsumptionKw)} kW`)
  else lines.push('Bills: no 24-month units entered')
  if (m.capacityByRoofKw != null)
    lines.push(`Roof: ${fmt(m.netFreeAreaSqft ?? 0)} sq ft net usable ÷ ${fmt(settings.areaPerKwSqft)} sq ft per kW = ${fmt(m.capacityByRoofKw)} kW`)
  else lines.push('Roof: no roof area entered')
  if (m.estimatedSystemSizeKw == null) lines.push('No estimate: enter the 24-month units or the roof area.')
  else if (m.estimateBasis === 'lower_of_both') lines.push(`Estimate: the lower of the two = ${fmt(m.estimatedSystemSizeKw)} kW`)
  else lines.push(`Estimate: ${fmt(m.estimatedSystemSizeKw)} kW (only the ${m.estimateBasis === 'roof' ? 'roof' : 'bills'} figure is known)`)
  return lines
}

/**
 * The value to show in the one "Recommended capacity (kW)" field when a survey is opened: the recommendation stored by
 * any earlier version (overrides, section 6, legacy section 9 / stored calculations), so opening and saving never loses it.
 */
export function initialRecommendedKw(survey: {
  data?: (MathData & { section9?: { systemSizeKw?: number | null } | null }) | null
  overrides?: MathOverrides | null
  calculations?: { recommendedSystemSizeKw?: number | null } | null
} | null | undefined): number | null {
  const o = positive(survey?.overrides?.overrideSystemSizeKw)
  if (o != null) return o
  if ((survey?.data?.formVersion ?? 1) >= FORM_VERSION) return null
  return positive(survey?.data?.section6?.feasibilityRecommendedCapacityKw)
    ?? positive(survey?.calculations?.recommendedSystemSizeKw)
    ?? positive(survey?.data?.section9?.systemSizeKw)
}
