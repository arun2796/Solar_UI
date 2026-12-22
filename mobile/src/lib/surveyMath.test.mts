// Same cases as the API's SurveyCalculatorTests.cs (client UAT, December 2026). Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  arrayKwp, DEFAULT_MATH_SETTINGS, explainEstimate, FORM_VERSION, initialRecommendedKw, legacyFillers, mathSettingsFromApi, resolveSurvey, round2, suggestedPanelCount,
  withoutLegacyFillers,
  type MathData, type MathOverrides,
} from './surveyMath.ts'

const v2 = (d: Omit<MathData, 'formVersion'> = {}): MathData => ({ ...d, formVersion: FORM_VERSION })
const o = (kw: number | null = null, panels: number | null = null, monthly: number | null = null): MathOverrides =>
  ({ overrideSystemSizeKw: kw, overrideNumberOfPanels: panels, overrideMonthlySavingsRs: monthly })

test('client screenshot: 390,200 units and 82,914 sq ft estimate 133.63 kW, recommendation stays Pending', () => {
  const r = resolveSurvey(v2({ section2: { units24Months: 390_200 }, section3: { availableAreaSqft: 82_914 } }), null)
  assert.equal(r.avgDailyUnits, 534.52)
  assert.equal(r.capacityByConsumptionKw, 133.63)
  assert.equal(r.capacityByRoofKw, 1658.28)
  assert.equal(r.estimatedSystemSizeKw, 133.63)
  assert.equal(r.estimateBasis, 'lower_of_both')
  assert.equal(r.recommendedSystemSizeKw, null)
  assert.equal(r.recommendationSource, 'pending')
  assert.equal(r.isShadowRisk, false)
  assert.ok(explainEstimate(r).join(' ').includes('÷ 730 days = 534.52 units/day; ÷ 4 units per kW per day = 133.63 kW'))
})

test('estimate uses the known capacity; none when neither is known; known zero is not missing', () => {
  assert.equal(resolveSurvey(v2({ section2: { units24Months: 73_000 } }), null).estimatedSystemSizeKw, 25)
  assert.equal(resolveSurvey(v2({ section3: { lengthFt: 50, widthFt: 25 } }), null).estimatedSystemSizeKw, 25)
  const none = resolveSurvey(v2(), null)
  assert.equal(none.estimatedSystemSizeKw, null)
  assert.equal(none.suggestedVerdict, null)
  const zero = resolveSurvey(v2({ section2: { units24Months: 0 }, section3: { availableAreaSqft: 1000 } }), null)
  assert.equal(zero.capacityByConsumptionKw, 0)
  assert.equal(zero.estimatedSystemSizeKw, 0)
  assert.equal(zero.suggestedVerdict, 'NOT_FEASIBLE')
})

test('obstructions are deducted; length × width wins over area', () => {
  const r = resolveSurvey(v2({ section3: { lengthFt: 100, widthFt: 50, availableAreaSqft: 9999, obstructionAreasSqft: [200, 150, -5] } }), null)
  assert.equal(r.grossAreaSqft, 5000)
  assert.equal(r.totalObstructionAreaSqft, 350)
  assert.equal(r.netFreeAreaSqft, 4650)
  assert.equal(r.capacityByRoofKw, 93)
})

test('settings from the API change the estimate; bad values keep defaults', () => {
  const s = mathSettingsFromApi({ generation_per_kw_per_day: '5', area_per_kw_sqft: '100', days_in_month: 'x', days_in_24_months: '-1' })
  assert.equal(s.generationPerKwPerDay, 5)
  assert.equal(s.daysInMonth, 30)
  assert.equal(s.daysIn24Months, 730)
  const r = resolveSurvey(v2({ section2: { units24Months: 73_000 }, section3: { availableAreaSqft: 1000 } }), null, s)
  assert.equal(r.capacityByConsumptionKw, 20)
  assert.equal(r.estimatedSystemSizeKw, 10)
})

test('rounding matches C# (halves away from zero)', () => {
  assert.equal(round2(1.005), 1.01)
  assert.equal(round2(2.675), 2.68)
  assert.equal(round2(0.125), 0.13)
  assert.equal(round2(-0.125), -0.13)
})

test('manual 25 kW controls the recommendation; no panel data without a chosen panel', () => {
  const r = resolveSurvey(v2({ section2: { units24Months: 390_200 }, section3: { availableAreaSqft: 82_914 } }), o(25))
  assert.equal(r.recommendedSystemSizeKw, 25)
  assert.equal(r.recommendationSource, 'manual')
  assert.equal(r.estimatedSystemSizeKw, 133.63)
  assert.equal(r.numberOfPanels, null)
  assert.equal(r.panelWpUsed, null)
})

for (const [wp, expected] of [[610, 1312], [620, 1291], [720, 1112]] as const) {
  test(`800 kW at ${wp} Wp suggests ${expected} panels`, () => {
    assert.equal(suggestedPanelCount(800, wp), expected)
    const r = resolveSurvey(v2({ section9: { panelWp: wp } }), o(800))
    assert.equal(r.numberOfPanels, expected)
    assert.equal(r.panelCountSource, 'suggested')
  })
}

test('explicit 1,111 × 720 Wp stays 1,111 = 799.92 kWp; the 800 kW target is not changed', () => {
  const r = resolveSurvey(v2({ section9: { panelWp: 720, panelTechnology: ' TOPCon bifacial ' } }), o(800, 1111))
  assert.equal(r.numberOfPanels, 1111)
  assert.equal(r.panelCountSource, 'manual')
  assert.equal(r.suggestedNumberOfPanels, 1112)
  assert.equal(r.actualArrayKwp, 799.92)
  assert.equal(arrayKwp(1111, 720), 799.92)
  assert.equal(r.arrayDifferenceKw, -0.08)
  assert.equal(r.recommendedSystemSizeKw, 800)
  assert.equal(r.panelTechnology, 'TOPCon bifacial')
})

test('₹7,20,000 a month is ₹86,40,000 a year; 800 kW × 4 × 30 = 96,000 units', () => {
  const r = resolveSurvey(v2({ section2: { units24Months: 390_200 }, section3: { availableAreaSqft: 82_914 } }), o(800, 1111, 720_000))
  assert.equal(r.unitsGeneratedPerMonth, 96_000)
  assert.equal(r.monthlySavingsRs, 720_000)
  assert.equal(r.annualSavingsRs, 8_640_000)
  assert.equal(r.savingsSource, 'manual')
  assert.equal(r.isShadowRisk, false)
})

test('savings are never invented without a tariff', () => {
  const none = resolveSurvey(v2(), o(25))
  assert.equal(none.monthlySavingsRs, null)
  assert.equal(none.savingsSource, null)
  const est = resolveSurvey(v2({ section2: { tariffRateRsPerUnit: 8 } }), o(25))
  assert.equal(est.monthlySavingsRs, 24_000)
  assert.equal(est.savingsSource, 'estimate')
})

test('legacy surveys keep the estimate as recommendation but never assume 550 Wp', () => {
  const legacy = resolveSurvey({ section2: { units24Months: 73_000 }, section9: { panelWp: 550 } }, null)
  assert.equal(legacy.recommendedSystemSizeKw, 25)
  assert.equal(legacy.recommendationSource, 'estimate')
  assert.equal(legacy.panelWpUsed, null)
  assert.equal(legacy.numberOfPanels, null)
  assert.equal(resolveSurvey({ section2: { units24Months: 73_000 }, section9: { panelWp: 540 } }, null).numberOfPanels, 47)
  assert.equal(resolveSurvey(v2({ section9: { panelWp: 550 } }), o(25)).panelWpUsed, 550)
  assert.equal(resolveSurvey({ section2: { units24Months: 73_000 }, section6: { feasibilityRecommendedCapacityKw: 30 } }, null).recommendedSystemSizeKw, 30)
  assert.equal(resolveSurvey(v2({ section6: { feasibilityRecommendedCapacityKw: 30 } }), null).recommendedSystemSizeKw, null)
})

test('SV-0004: old survey with 800 kW / 1,111 panels, the old 550 Wp and the old editor 4 h shows no Wp and no shadow warning', () => {
  const data = { section2: { units24Months: 390_200 }, section3: { availableAreaSqft: 82_914 }, section4: { shadowObserved: 'NO', totalShadowFreeSunHours: 4 }, section9: { panelWp: 550 } }
  const r = resolveSurvey(data, o(800, 1111))
  assert.equal(r.recommendedSystemSizeKw, 800)
  assert.equal(r.numberOfPanels, 1111)
  assert.equal(r.panelWpUsed, null)
  assert.equal(r.actualArrayKwp, null)
  assert.equal(r.isShadowRisk, false)
  assert.deepEqual(legacyFillers(data), { panelWp: true, sunHours: true })
  const clean = withoutLegacyFillers(data)
  assert.equal(clean.section9?.panelWp, null)
  assert.equal(clean.section4?.totalShadowFreeSunHours, null)
  assert.equal(data.section9.panelWp, 550, 'the stored copy is not changed')
  // windows that add up to 4 are a real measurement; form v2 values are never fillers
  assert.equal(legacyFillers({ section4: { totalShadowFreeSunHours: 4, sunExposure8To10AmHours: 1, sunExposure10AmTo2PmHours: 2, sunExposure2To5PmHours: 1 } }).sunHours, false)
  assert.deepEqual(legacyFillers(v2({ section4: { totalShadowFreeSunHours: 4 }, section9: { panelWp: 550 } })), { panelWp: false, sunHours: false })
  assert.equal(withoutLegacyFillers(v2({ section9: { panelWp: 550 } })).section9?.panelWp, 550)
})

const shadowCases: [string | null, number | null, number | null, boolean][] = [
  [null, null, null, false], ['NO', 80, null, false], ['YES', 30, null, false], ['YES', 31, null, true],
  [null, null, 6, false], [null, null, 5, true], ['NO', null, 5, true],
]
for (const [observed, pct, hours, expected] of shadowCases) {
  test(`shadow warning: observed=${observed} shade=${pct}% sun=${hours}h → ${expected}`, () => {
    const r = resolveSurvey(v2({ section4: { shadowObserved: observed, shadowAreaPercent: pct, totalShadowFreeSunHours: hours } }), o(25))
    assert.equal(r.isShadowRisk, expected)
    assert.equal(r.shadowWarnings.length, expected ? 1 : 0)
    if (pct === 31) assert.match(r.shadowWarnings[0], /31%.*above 30%/)
    if (hours === 5) assert.match(r.shadowWarnings[0], /5 hours.*below 6 hours/)
  })
}

test('roof warnings name the values', () => {
  const s = resolveSurvey(v2({ section2: { units24Months: 390_200 }, section3: { availableAreaSqft: 5000 } }), null)
  assert.equal(s.roofWarnings.length, 1)
  assert.match(s.roofWarnings[0], /100 kW.*133.63 kW/)
  const m = resolveSurvey(v2({ section3: { availableAreaSqft: 1000 } }), o(25))
  assert.match(m.roofWarnings[0], /25 kW.*20 kW/)
  assert.equal(m.suggestedVerdict, 'CONDITIONAL')
})

test('cable length adds the buffer', () => {
  assert.equal(resolveSurvey(v2({ section5: { cableRouteLengthsM: [35, 20, -1] } }), null).totalCableLengthM, 66)
})

test('initialRecommendedKw maps every earlier place a recommendation was stored', () => {
  assert.equal(initialRecommendedKw({ data: v2(), overrides: o(25) }), 25)
  assert.equal(initialRecommendedKw({ data: v2({ section6: { feasibilityRecommendedCapacityKw: 30 } }) }), null)
  assert.equal(initialRecommendedKw({ data: { section6: { feasibilityRecommendedCapacityKw: 30 } } }), 30)
  assert.equal(initialRecommendedKw({ data: {}, calculations: { recommendedSystemSizeKw: 45 } }), 45)
  assert.equal(initialRecommendedKw({ data: { section9: { systemSizeKw: 12 } } as MathData }), 12)
  assert.equal(initialRecommendedKw(null), null)
  assert.deepEqual(DEFAULT_MATH_SETTINGS.generationPerKwPerDay, 4)
})

test('the admin website has the same file', () => {
  const here = dirname(fileURLToPath(import.meta.url))
  for (const name of ['surveyMath.ts', 'pdfFileName.ts', 'surveyMerge.ts']) {
    const other = [join(here, '../../../admin-web/src/lib', name), join(here, '../../../mobile/src/lib', name)].find(p => p !== join(here, name) && existsSync(p))
    if (!other) continue   // the other app is not checked out next to this one
    assert.equal(readFileSync(join(here, name), 'utf8').replace(/\r\n/g, '\n'), readFileSync(other, 'utf8').replace(/\r\n/g, '\n'), `${name} differs from ${other}`)
  }
})
