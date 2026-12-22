// Three-way merge of a survey save that met "Survey was modified elsewhere" (HTTP 409). KEEP IDENTICAL:
// mobile/src/lib/surveyMerge.ts and admin-web/src/lib/surveyMerge.ts (a test fails when they differ).
// Tests: surveyMerge.test.mts.
//
//   base   = the copy this editor started from (its last known server version)
//   mine   = what this editor wants to save now
//   theirs = the newest copy on the server
//
// Every leaf (data.section4.shadowAreaPercent, overrides.overrideMonthlySavingsRs, data.section5.cableRouteLengthsM…)
// is decided on its own: changed only here → mine; changed only there → theirs; changed to the same value → that value;
// changed differently → a conflict the person resolves. Arrays are one value. Version checks stay on: the merged copy is
// saved with the newest version and is refused again if the server moved on meanwhile.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

export interface MergeConflict {
  path: string        // e.g. "data.section9.panelWp"
  label: string       // e.g. "Panel rating (Wp)"
  base: Json
  mine: Json
  theirs: Json
}

export interface MergeResult<T> {
  merged: T
  conflicts: MergeConflict[]
  /** Paths where the newer server value was taken (shown as "updated in the office / on the phone"). */
  takenFromTheirs: string[]
}

export interface MergeOptions {
  /**
   * When true, an empty value in `mine` never replaces a value in `theirs`, even when both sides changed it.
   * Used for phone syncs: a phone cannot blank a value the office entered.
   */
  protectTheirsFromNulls?: boolean
}

const isObject = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isEmpty = (v: unknown) => v === null || v === undefined || v === ''

/** Value equality: null, undefined and '' are the same; numbers by value; arrays and objects deeply. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) && isEmpty(b)
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b)
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]))
  if (isObject(a) && isObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of keys) if (!sameValue(a[k], b[k])) return false
    return true
  }
  return a === b
}

export function mergeSurvey<T>(base: T | null | undefined, mine: T, theirs: T, opts: MergeOptions = {}, labels: Record<string, string> = SURVEY_LABELS): MergeResult<T> {
  const conflicts: MergeConflict[] = []
  const takenFromTheirs: string[] = []

  const walk = (b: unknown, m: unknown, t: unknown, path: string): Json => {
    if (isObject(m) || isObject(t) || (isObject(b) && (m === undefined || t === undefined))) {
      const mo = isObject(m) ? m : null, to = isObject(t) ? t : null, bo = isObject(b) ? b : null
      if (mo === null && to === null) return leaf(b, m, t, path)
      const keys = new Set([...Object.keys(mo ?? {}), ...Object.keys(to ?? {}), ...Object.keys(bo ?? {})])
      const out: Record<string, Json> = {}
      for (const k of keys) {
        const v = walk(bo?.[k], mo?.[k], to?.[k], path ? `${path}.${k}` : k)
        if (v !== undefined) out[k] = v
      }
      return out
    }
    return leaf(b, m, t, path)
  }

  const leaf = (b: unknown, m: unknown, t: unknown, path: string): Json => {
    const mineChanged = base == null ? !isEmpty(m) : !sameValue(m, b)
    const theirsChanged = base == null ? !isEmpty(t) : !sameValue(t, b)
    if (sameValue(m, t)) return (m ?? t ?? null) as Json
    if (mineChanged && !theirsChanged) return (m ?? null) as Json
    if (!mineChanged && theirsChanged) { takenFromTheirs.push(path); return (t ?? null) as Json }
    if (opts.protectTheirsFromNulls && isEmpty(m) && !isEmpty(t)) { takenFromTheirs.push(path); return t as Json }
    if (!mineChanged && !theirsChanged) return (m ?? null) as Json
    conflicts.push({ path, label: labelFor(path, labels), base: (b ?? null) as Json, mine: (m ?? null) as Json, theirs: (t ?? null) as Json })
    return (t ?? null) as Json   // until resolved, the server's value stands
  }

  const merged = walk(base, mine, theirs, '') as unknown as T
  return { merged, conflicts, takenFromTheirs }
}

/** Applies the person's choices ('mine' | 'theirs') to a merge result. */
export function resolveConflicts<T>(merged: T, conflicts: MergeConflict[], choice: Record<string, 'mine' | 'theirs'>): T {
  const out = JSON.parse(JSON.stringify(merged ?? null)) as Record<string, Json>
  for (const c of conflicts) {
    const value = (choice[c.path] ?? 'theirs') === 'mine' ? c.mine : c.theirs
    const keys = c.path.split('.')
    let node: Record<string, Json> = out
    for (const k of keys.slice(0, -1)) {
      if (!isObject(node[k])) node[k] = {}
      node = node[k] as Record<string, Json>
    }
    node[keys[keys.length - 1]] = value
  }
  return out as unknown as T
}

function labelFor(path: string, labels: Record<string, string>): string {
  const key = path.replace(/^data\./, '')
  return labels[key] ?? labels[path] ?? key.split('.').pop()!.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())
}

/** Readable names for the fields people most often edit on both sides. */
export const SURVEY_LABELS: Record<string, string> = {
  'section0.customerName': 'Customer name',
  'section0.siteAddress': 'Site address',
  'section0.dateOfVisit': 'Visit date',
  'section1.contactPerson': 'Contact person',
  'section1.phone': 'Phone',
  'section1.email': 'Email',
  'section2.units24Months': 'Units, last 24 months',
  'section2.tariffRateRsPerUnit': 'Tariff rate (₹/unit)',
  'section3.availableAreaSqft': 'Available area (sq ft)',
  'section4.shadowObserved': 'Shadow observed',
  'section4.shadowAreaPercent': 'Shadow area (%)',
  'section4.totalShadowFreeSunHours': 'Measured shadow-free sunlight (hours)',
  'section6.feasibilityRecommendedCapacityKw': 'Recommended capacity (kW)',
  'section8.generalObservations': 'Remarks',
  'section9.verdict': 'Verdict',
  'section9.panelWp': 'Panel rating (Wp)',
  'section9.panelTechnology': 'Panel technology',
  'section9.numberOfPanels': 'Number of panels',
  'section9.systemSizeKw': 'Recommended capacity (kW)',
  'overrides.overrideSystemSizeKw': 'Recommended capacity (kW)',
  'overrides.overrideNumberOfPanels': 'Number of panels',
  'overrides.overrideMonthlySavingsRs': 'Monthly savings (₹)',
  'overrides.overrideReason': 'Reason / note',
}
