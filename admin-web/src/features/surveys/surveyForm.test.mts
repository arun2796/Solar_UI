// Admin edit form -> save payload (client UAT, December 2026). Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSurveyPayload, displayValue, formFromSurvey, mergeForSave, rupees, validateSurveyForm, type SurveyForm, type SurveyLike } from './surveyForm.ts'
import { resolveSurvey } from '../../lib/surveyMath.ts'
import { resolveConflicts } from '../../lib/surveyMerge.ts'

const empty: SurveyLike = {
  customerName: 'VGN Stafford', siteAddress: 'Chennai', siteType: 'commercial', verdict: null,
  data: { section0: { customerName: 'VGN Stafford', siteAddress: 'Chennai', siteType: 'commercial', dateOfVisit: '2026-12-22' } },
  overrides: null,
}
const edit = (s: SurveyLike, change: Partial<SurveyForm>) => buildSurveyPayload(s, { ...formFromSurvey(s), ...change })

test('an untouched form invents nothing: no sun hours, no shadow answer, no verdict, no roof or electrical defaults', () => {
  const p = edit(empty, {})
  assert.equal(p.data.formVersion, 2)
  for (const s of ['section1', 'section2', 'section3', 'section4', 'section5', 'section6']) assert.equal(p.data[s], undefined, `${s} not created`)
  assert.equal(p.data.section9?.verdict ?? null, null)
  assert.equal(p.overrides, null, 'no reason fallback, no overrides')
  const f = formFromSurvey(empty)
  assert.equal(f['section4.totalShadowFreeSunHours'], '')
  assert.equal(f['section4.shadowObserved'], '')
  assert.equal(f['section2.phaseType'], '')
  assert.equal(f['section9.panelWp'], '', 'no 550 / 620 Wp default')
  assert.equal(f['section9.includeFinancials'], false)
})

test('the reported bug: a survey with no measured sunlight saves no 4 h and gets no shadow warning', () => {
  const p = edit(empty, { 'section2.units24Months': '390200' })
  assert.equal(p.data.section4, undefined)
  assert.deepEqual(resolveSurvey(p.data, p.overrides).shadowWarnings, [])
})

test('blank number is null, 0 and NO are kept', () => {
  const s: SurveyLike = { ...empty, data: { ...empty.data, section4: { shadowObserved: 'YES', shadowAreaPercent: 12, totalShadowFreeSunHours: 7 } } }
  const p = edit(s, { 'section4.shadowAreaPercent': '', 'section4.totalShadowFreeSunHours': '0', 'section5.wifiAvailable': 'NO' })
  assert.equal(p.data.section4.shadowAreaPercent, null)
  assert.equal(p.data.section4.totalShadowFreeSunHours, 0)
  assert.equal(p.data.section5.wifiAvailable, 'NO')
})

test('Shadow observed = NO clears the shade % and sources', () => {
  const s: SurveyLike = { ...empty, data: { ...empty.data, section4: { shadowObserved: 'YES', shadowAreaPercent: 31, shadowSources: 'Tank', totalShadowFreeSunHours: 5 } } }
  const p = edit(s, { 'section4.shadowObserved': 'NO' })
  assert.equal(p.data.section4.shadowAreaPercent, null)
  assert.equal(p.data.section4.shadowSources, null)
  assert.equal(p.data.section4.totalShadowFreeSunHours, 5, 'measured sunlight is not a shade value')
})

test('warning thresholds: blank / No / 30% / 6 h none; 31% or 5 h warn with the reason', () => {
  const warn = (c: Partial<SurveyForm>) => { const p = edit(empty, c); return resolveSurvey(p.data, p.overrides).shadowWarnings }
  assert.deepEqual(warn({}), [])
  assert.deepEqual(warn({ 'section4.shadowObserved': 'NO', 'section4.shadowAreaPercent': '80' }), [])
  assert.deepEqual(warn({ 'section4.shadowObserved': 'YES', 'section4.shadowAreaPercent': '30', 'section4.totalShadowFreeSunHours': '6' }), [])
  assert.match(warn({ 'section4.shadowObserved': 'YES', 'section4.shadowAreaPercent': '31' })[0], /Shade covers 31% .*above 30%/)
  assert.match(warn({ 'section4.totalShadowFreeSunHours': '5' })[0], /5 hours a day \(below 6 hours\)/)
})

test('changing a contact field leaves every other section and the overrides exactly as stored', () => {
  const s: SurveyLike = {
    ...empty,
    data: {
      ...empty.data, formVersion: 2,
      section1: { contactPerson: 'Ravi ', phone: null, numberOfTowers: 3 },
      section3: { roofCondition: 'Good', obstructionAreasSqft: [10, 20], tilt: null },
      section4: { shadowObserved: 'YES', shadowAreaPercent: 0, sunExposure8To10AmHours: 2 },
      section9: { verdict: 'FEASIBLE', panelWp: 620, panelTechnology: 'TOPCon bifacial', includeFinancials: true, systemSizeKw: 800 },
    },
    overrides: { overrideSystemSizeKw: 800, overrideNumberOfPanels: 1291, overrideMonthlySavingsRs: 720000, overrideReason: null },
  }
  const p = edit(s, { 'section1.phone': '9876543210' })
  assert.deepEqual(p.data.section1, { contactPerson: 'Ravi ', phone: '9876543210', numberOfTowers: 3 })
  for (const k of ['section3', 'section4', 'section9']) assert.deepEqual(p.data[k], s.data![k], k)
  assert.deepEqual(p.overrides, s.overrides)
})

test('one capacity field: legacy recommendation is kept as the override; blank capacity is Pending', () => {
  const legacy: SurveyLike = { ...empty, data: { ...empty.data, section6: { feasibilityRecommendedCapacityKw: 25 } } }
  assert.equal(formFromSurvey(legacy)['overrides.overrideSystemSizeKw'], '25')
  assert.equal(edit(legacy, {}).overrides!.overrideSystemSizeKw, 25)
  const p = edit({ ...legacy, data: { ...legacy.data, formVersion: 2 } }, {})
  assert.equal(p.overrides, null)
  assert.equal(resolveSurvey(p.data, p.overrides).recommendationSource, 'pending')
})

test('panels, Wp, technology, savings and the PDF switch are stored where the API reads them', () => {
  const p = edit(empty, {
    'overrides.overrideSystemSizeKw': '800', 'overrides.overrideNumberOfPanels': '1111', 'section9.panelWp': '720',
    'section9.panelTechnology': ' TOPCon bifacial ', 'overrides.overrideMonthlySavingsRs': '720000', 'section9.includeFinancials': true,
  })
  assert.deepEqual(p.overrides, { overrideSystemSizeKw: 800, overrideNumberOfPanels: 1111, overrideMonthlySavingsRs: 720000, overrideReason: null })
  assert.equal(p.data.section9.panelWp, 720)
  assert.equal(p.data.section9.panelTechnology, 'TOPCon bifacial')
  assert.equal(p.data.section9.includeFinancials, true)
  const m = resolveSurvey(p.data, p.overrides)
  assert.equal(m.actualArrayKwp, 799.92)
  assert.equal(m.arrayDifferenceKw, -0.08)
  assert.equal(m.annualSavingsRs, 8_640_000)
  assert.equal(rupees(m.annualSavingsRs!), '₹86,40,000')
  assert.equal(rupees(720000), '₹7,20,000')
})

test('the reason is optional and never filled in', () => {
  const p = edit(empty, { 'overrides.overrideSystemSizeKw': '10' })
  assert.equal(p.overrides!.overrideReason, null)
  assert.deepEqual(validateSurveyForm({ ...formFromSurvey(empty), 'overrides.overrideSystemSizeKw': '10' }), [])
})

test('validation: required name/address, ranges, whole panel count; blanks are fine', () => {
  const f = formFromSurvey(empty)
  assert.deepEqual(validateSurveyForm(f), [])
  const errs = validateSurveyForm({ ...f, 'section0.customerName': ' ', 'section9.panelWp': '2500', 'overrides.overrideNumberOfPanels': '10.5', 'section4.shadowAreaPercent': '101', 'overrides.overrideMonthlySavingsRs': '-1' })
  assert.equal(errs.length, 5, errs.join('\n'))
})

test('409 merge: non-overlapping edits combine; server-written copies are not reported', () => {
  const base = edit(empty, {})
  const mine = edit(empty, { 'section1.phone': '9876543210' })
  const theirs = { data: { ...base.data, section9: { panelWp: 720, systemSizeKw: 800 }, section6: { feasibilityRecommendedCapacityKw: 800 } }, overrides: { overrideSystemSizeKw: 800 } }
  const r = mergeForSave(base, mine, theirs)
  assert.deepEqual(r.conflicts, [])
  assert.equal(r.merged.data.section1.phone, '9876543210')
  assert.equal(r.merged.data.section9.panelWp, 720)
  assert.equal(r.merged.overrides!.overrideSystemSizeKw, 800)
  assert.deepEqual(r.takenFromTheirs.sort(), ['Panel rating (Wp)', 'Recommended capacity (kW)'])
})

test('409 merge: the same field changed both sides is a labelled conflict; the choice is applied', () => {
  const base = edit(empty, {})
  const mine = edit(empty, { 'section9.panelWp': '620', 'overrides.overrideMonthlySavingsRs': '500000' })
  const theirs = edit(empty, { 'section9.panelWp': '720', 'overrides.overrideMonthlySavingsRs': '720000' })
  const r = mergeForSave(base, mine, theirs)
  assert.deepEqual(r.conflicts.map(c => c.label).sort(), ['Monthly savings (₹)', 'Panel rating (Wp)'])
  const resolved = resolveConflicts(r.merged, r.conflicts, { 'data.section9.panelWp': 'mine', 'overrides.overrideMonthlySavingsRs': 'theirs' })
  assert.equal(resolved.data.section9.panelWp, 620)
  assert.equal(resolved.overrides!.overrideMonthlySavingsRs, 720000)
})

test('conflict values are shown readably', () => {
  assert.equal(displayValue(null), '(blank)')
  assert.equal(displayValue(720000), '7,20,000')
  assert.equal(displayValue(true), 'Yes')
  assert.equal(displayValue(['A', 'B']), 'A, B')
})

test('SV-0004: an old survey opens without the old 550 Wp / 4 h, and saving stores them blank', () => {
  const sv4: SurveyLike = {
    ...empty,
    data: {
      ...empty.data,
      section2: { units24Months: 390_200 }, section3: { availableAreaSqft: 82_914 },
      section4: { shadowObserved: 'NO', totalShadowFreeSunHours: 4 },
      section9: { panelWp: 550, numberOfPanels: 1111, systemSizeKw: 800 },
    },
    overrides: { overrideSystemSizeKw: 800, overrideNumberOfPanels: 1111 },
  }
  const f = formFromSurvey(sv4)
  assert.equal(f['section9.panelWp'], '', '550 was the old app default, not a choice')
  assert.equal(f['section4.totalShadowFreeSunHours'], '', '4 h was the old editor filler')
  assert.equal(f['overrides.overrideSystemSizeKw'], '800')
  assert.equal(f['overrides.overrideNumberOfPanels'], '1111')

  const p = edit(sv4, {})
  assert.equal(p.data.formVersion, 2)
  assert.equal(p.data.section9.panelWp, null)
  assert.equal(p.data.section4.totalShadowFreeSunHours, null)
  assert.equal(p.data.section4.shadowObserved, 'NO', 'other answers stay')
  const r = resolveSurvey(p.data, p.overrides)
  assert.equal(r.panelWpUsed, null)
  assert.equal(r.isShadowRisk, false)

  // choosing a rating after the panel count works as usual
  const chosen = edit(sv4, { 'section9.panelWp': '720' })
  assert.equal(chosen.data.section9.panelWp, 720)
  assert.equal(resolveSurvey(chosen.data, chosen.overrides).actualArrayKwp, 799.92)
})
