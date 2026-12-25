// Phone form <-> API survey. Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backendToSections, calculateSections, sectionsToBackendData, toWire, type ServerSurvey } from './surveyMapping.ts'
import { defaultSurveySections } from './surveyTypes.ts'

const blank = () => defaultSurveySections('Engineer A')

test('a basic survey sends no invented values', () => {
  const s = blank()
  s.section0.customerName = 'Basic Ltd'
  s.section0.siteAddress = '1 Road'
  const d = sectionsToBackendData(s, null)
  assert.equal(d.formVersion, 2)
  assert.equal(d.section0.gpsAccuracy, null, 'no made-up GPS accuracy')
  assert.equal(d.section0.gpsLatitude, null)
  assert.equal(d.section1.customerType, null)
  assert.equal(d.section1.phone, null)
  assert.equal(d.section2.phaseType, null)
  assert.equal(d.section2.tariffCategory, null)
  assert.equal(d.section2.tariffRateRsPerUnit, null, 'no tariff from a default category')
  assert.equal(d.section2.netMeteringAvailable, null)
  assert.equal(d.section3.orientation, null)
  assert.equal(d.section3.tilt, null)
  assert.equal(d.section3.tiltAngleDeg, null)
  assert.equal(d.section3.obstructionsDescription, null)
  assert.equal(d.section4.shadowObserved, null)
  assert.equal(d.section4.shadowAreaPercent, null)
  assert.equal(d.section4.totalShadowFreeSunHours, null, 'no four hours')
  assert.equal(d.section5.wifiAvailable, null)
  assert.equal(d.section6.cableRouteFeasible, null)
  assert.equal(d.section6.structuralReinforcementNeeded, null)
  assert.equal(d.section8.customerRepName, null, 'no fallback to the contact person')
  assert.equal(d.section9.verdict, null)
  assert.equal(d.section9.panelWp, null, 'no 550 Wp')
  assert.equal(d.section9.systemSizeKw, null)
  const m = calculateSections(s, null)
  assert.equal(m.recommendedSystemSizeKw, null)
  assert.equal(m.isShadowRisk, false)
  assert.equal(m.suggestedVerdict, null)
})

test('zero and No are answers; No clears inactive shade values; measured sunlight is kept', () => {
  const s = blank()
  s.section2.history24MonthsUnits = 0
  s.section2.netMetering = false
  s.section4.shadowObserved = false
  s.section4.shadowAreaPercent = 80
  s.section4.shadowSources = 'Tower'
  s.section4.sunHours8to10 = 2; s.section4.sunHours10to2 = 2; s.section4.sunHours2to5 = 1
  const d = sectionsToBackendData(s, null)
  assert.equal(d.section2.units24Months, 0)
  assert.equal(d.section2.netMeteringAvailable, 'NO')
  assert.equal(d.section4.shadowObserved, 'NO')
  assert.equal(d.section4.shadowAreaPercent, null)
  assert.equal(d.section4.shadowSources, null)
  assert.equal(d.section4.totalShadowFreeSunHours, 5)
  const m = calculateSections(s, null)
  assert.equal(m.isShadowRisk, true)
  assert.match(m.shadowWarnings[0], /5 hours/)
})

test('obstruction rows count only when obstructions is Yes', () => {
  const s = blank()
  s.section3.availableAreaSqft = 1000
  s.section3.obstructionAreas = [{ description: 'Tank', areaSqft: 200 }]
  s.section3.hasObstructions = false
  assert.deepEqual(sectionsToBackendData(s, null).section3.obstructionAreasSqft, [])
  assert.equal(calculateSections(s, null).netFreeAreaSqft, 1000)
  s.section3.hasObstructions = true
  assert.deepEqual(sectionsToBackendData(s, null).section3.obstructionAreasSqft, [200])
  assert.equal(calculateSections(s, null).netFreeAreaSqft, 800)
})

test('the one recommendation, panels and savings go up as overrides (older section 6 value kept)', () => {
  const s = blank()
  s.section9.panelWp = 720
  s.section9.panelTechnology = 'TOPCon bifacial'
  const w = toWire(s, { capacityKw: 800, numberOfPanels: 1111, monthlySavingsRs: 720_000, overrideReason: null })
  assert.deepEqual(w.overrides, { overrideSystemSizeKw: 800, overrideNumberOfPanels: 1111, overrideMonthlySavingsRs: 720_000, overrideReason: null })
  assert.equal(w.data.section6.feasibilityRecommendedCapacityKw, 800)
  assert.equal(w.data.section9.annualSavingsRs, 8_640_000)
  const m = calculateSections(s, { capacityKw: 800, numberOfPanels: 1111, monthlySavingsRs: 720_000, overrideReason: null })
  assert.equal(m.actualArrayKwp, 799.92)
  assert.equal(m.annualSavingsRs, 8_640_000)

  const old = blank()
  old.section6.recommendedCapacityKw = 25          // a draft saved by the previous app version
  assert.equal(toWire(old, { capacityKw: null, numberOfPanels: null, overrideReason: null }).overrides.overrideSystemSizeKw, 25)
})

const server: ServerSurvey = {
  id: 'srv-1', version: 7, surveyRef: 'SV-0100', customerName: 'Handover Industries', siteAddress: '9 Road', siteType: 'commercial',
  engineerSignaturePath: null, customerSignaturePath: 'c.png',
  data: {
    formVersion: 2,
    section0: { clientId: null, customerName: 'Handover Industries', siteAddress: '9 Road', dateOfVisit: '2026-12-22', gpsLatitude: 13.1, gpsLongitude: 80.2, gpsAccuracy: 8, siteType: 'commercial' },
    section1: { contactPerson: 'Mr. Contact', phone: '9876543210', email: null, customerType: 'Commercial', designation: null, numberOfUnitsOrFlats: null, numberOfTowers: 0 },
    section2: { ebServiceNumbers: ['01-2'], sanctionedLoadKw: 50, contractDemandKva: null, phaseType: 'Three', monthlyBillRs: null, tariffCategory: 'HT', tariffRateRsPerUnit: 8.5, netMeteringAvailable: 'NO', units24Months: 390200, amountPaid24Months: null },
    section3: { installationType: 'RCC', availableAreaSqft: 82914, roofCondition: null, orientation: 'South', tilt: null, tiltAngleDeg: 0, lengthFt: null, widthFt: null, obstructionsDescription: 'Water tank', obstructionAreasSqft: [120], waterproofingStatus: null, materialAccess: 'lift' },
    section4: { shadowSources: null, shadowObserved: 'NO', timeOfObservation: null, shadowAreaPercent: null, sunExposure8To10AmHours: null, sunExposure10AmTo2PmHours: null, sunExposure2To5PmHours: null, totalShadowFreeSunHours: 7 },
    section5: { mdbLocation: 'Basement', roofToInverterDistanceM: 25, inverterSpaceAvailable: null, earthingPointsAvailable: '4 points', wifiAvailable: 'YES', ebMeterLocation: null, acdbLocation: null, cableRouteLengthsM: [35, 20], earthPitLocation: null },
    section6: { feasibilityRecommendedCapacityKw: 800, mountingStructureType: 'GI', cableRouteFeasible: 'YES', structuralReinforcementNeeded: null, safetyAndAccessConstraints: null },
    section7: { hasEbBillPhoto: true, hasIdProofPhoto: false, hasRoofPhotos: true, hasPanelPhoto: false },
    section8: { generalObservations: 'Roof clean', specialRequirements: null, risks: null, customerRepName: 'Mr. Rep' },
    section9: { verdict: null, systemSizeKw: 800, numberOfPanels: 1111, areaRequiredSqft: null, panelWp: 720, unitsPerMonth: null, tariffRate: 8.5, monthlySavingsRs: 720000, annualSavingsRs: 8640000, recommendationNote: null, conditions: null, panelTechnology: 'TOPCon bifacial', includeFinancials: null },
  },
  overrides: { overrideSystemSizeKw: 800, overrideNumberOfPanels: 1111, overrideMonthlySavingsRs: 720000, overrideReason: null },
}

test('a reassigned draft loads into the phone with every answer, and saving it changes nothing', () => {
  const { sections, overrides } = backendToSections(server, 'SAEE', null, '2026-12-23')
  assert.equal(sections.section0.engineerName, 'SAEE')
  assert.equal(sections.section0.visitDate, '2026-12-22')
  assert.equal(sections.section2.history24MonthsUnits, 390200)
  assert.equal(sections.section3.hasObstructions, true)
  assert.equal(sections.section4.shadowObserved, false)
  assert.equal(sections.section4.sunHoursTotal, 7)
  assert.equal(sections.section5.earthingPoints, 4)
  assert.equal(sections.section8.customerSigned, true)
  assert.equal(overrides.capacityKw, 800)
  assert.equal(overrides.monthlySavingsRs, 720000)

  const back = toWire(sections, overrides)
  for (const k of ['section0', 'section1', 'section2', 'section3', 'section4', 'section6', 'section7', 'section8', 'section9'] as const)
    assert.deepEqual(back.data[k], server.data![k], `${k} changed on a load + save round trip`)
  assert.deepEqual(back.data.section5.cableRouteLengthsM, [35, 20])
  assert.deepEqual(back.overrides, server.overrides)
})

test('labels the server does not keep survive a reload from the server', () => {
  const prev = blank()
  prev.section5.cableRoutes = [{ label: 'DC run', lengthM: 35 }, { label: 'AC run', lengthM: 20 }]
  prev.section4.sunHours8to10 = 2; prev.section4.sunHours10to2 = 3; prev.section4.sunHours2to5 = 2
  const { sections } = backendToSections(server, 'SAEE', prev)
  assert.deepEqual(sections.section5.cableRoutes.map(r => r.label), ['DC run', 'AC run'])
  assert.equal(sections.section4.sunHours10to2, 3)
  assert.equal(sections.section4.sunHoursTotal, null)
})

test('an older survey shows its stored recommendation in the one field', () => {
  const legacy: ServerSurvey = { id: 'x', data: { section2: { units24Months: 73000 } }, overrides: null, calculations: { recommendedSystemSizeKw: 25 } }
  assert.equal(backendToSections(legacy, 'A').overrides.capacityKw, 25)
})

test('the client\'s options survive a reload from the server; an old tariff category is kept', () => {
  const s = blank()
  s.section0.siteType = 'independent_house'
  s.section3.orientation = 'South-North'
  for (const c of ['LA1A', 'LA1D', 'LM51', 'HT1', 'LT-1', 'HT'] as const) {
    s.section2.tariffCategory = c
    const data = sectionsToBackendData(s, null)
    const back = backendToSections({ siteType: 'independent_house', data } as unknown as ServerSurvey).sections
    assert.equal(back.section0.siteType, 'independent_house')
    assert.equal(back.section3.orientation, 'South-North')
    assert.equal(back.section2.tariffCategory, c)
  }
})
