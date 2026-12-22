// Phone form (sections) <-> API survey (data + overrides). Pure functions, no React Native imports, so they are tested
// with node (surveyMapping.test.mts). Rules:
//  - an unanswered field goes up as null (never a default: no "South", "Flat", "YES", 4 h, 550 Wp, FEASIBLE…);
//  - 0 and "NO" are answers and go up as they are;
//  - Shadow observed = No clears the inactive shade values (sources, time, shade %);
//  - obstruction rows count only when "Obstructions on roof" is Yes;
//  - the one Recommended capacity, panel count and monthly savings live in the overrides (form version 2).
import { FORM_VERSION, initialRecommendedKw, resolveSurvey, withoutLegacyFillers, round2, type MathSettings, type SurveyMath } from './surveyMath.ts'
import type {
  CustomerType, InstallationType, MaterialAccess, PhaseType, RoofCondition, RoofOrientation, SiteType, SurveyOverrides,
  SurveySections, SurveyVerdict, TariffCategory, TiltType,
} from './surveyTypes.ts'

const text = (v: string | null | undefined): string | null => (v != null && v.trim() !== '' ? v.trim() : null)
const yesNo = (v: boolean | null | undefined): 'YES' | 'NO' | null => (v === true ? 'YES' : v === false ? 'NO' : null)
const fromYesNo = (v: string | null | undefined): boolean | null => (v?.toUpperCase() === 'YES' ? true : v?.toUpperCase() === 'NO' ? false : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T | null => {
  if (typeof v !== 'string') return null
  return options.find(o => o.toLowerCase() === v.toLowerCase()) ?? null
}

/** Shadow-free hours: the three windows when any was entered, else a total entered elsewhere, else older yes/no bands. */
export function shadowFreeSunHours(s4: SurveySections['section4'] | null | undefined): number | null {
  const bands = [s4?.sunHours8to10, s4?.sunHours10to2, s4?.sunHours2to5]
  if (bands.some(h => h != null)) return round2(bands.reduce<number>((sum, h) => sum + Math.max(0, h ?? 0), 0))
  if (s4?.sunHoursTotal != null) return s4.sunHoursTotal
  if (!s4?.sunExposure8to10 && !s4?.sunExposure10to2 && !s4?.sunExposure2to5) return null
  return (s4.sunExposure8to10 ? 2 : 0) + (s4.sunExposure10to2 ? 4 : 0) + (s4.sunExposure2to5 ? 3 : 0)
}

/** The recommendation shown in the one field: overrides, else what an older version of the app kept in section 6. */
export function recommendedKwOf(sections: SurveySections | null | undefined, overrides: SurveyOverrides | null | undefined): number | null {
  return num(overrides?.capacityKw) ?? num(sections?.section6?.recommendedCapacityKw) ?? null
}

export function overridesToBackend(sections: SurveySections | null | undefined, o: SurveyOverrides | null | undefined) {
  return {
    overrideSystemSizeKw: recommendedKwOf(sections, o),
    overrideNumberOfPanels: num(o?.numberOfPanels),
    overrideMonthlySavingsRs: num(o?.monthlySavingsRs),
    overrideReason: text(o?.overrideReason),
  }
}

export function sectionsToBackendData(sections: SurveySections, overrides?: SurveyOverrides | null) {
  const s0 = sections?.section0, s1 = sections?.section1, s2 = sections?.section2, s3 = sections?.section3, s4 = sections?.section4
  const s5 = sections?.section5, s6 = sections?.section6, s7 = sections?.section7, s8 = sections?.section8, s9 = sections?.section9
  const o = overridesToBackend(sections, overrides)

  const sunHours = shadowFreeSunHours(s4)
  const windows = [s4?.sunHours8to10, s4?.sunHours10to2, s4?.sunHours2to5].some(h => h != null)
  const band = (hours: number | null | undefined, yes: boolean | undefined, full: number) =>
    windows ? (hours ?? null) : sunHours != null && s4?.sunHoursTotal == null ? (yes ? full : 0) : null
  const shadeActive = s4?.shadowObserved !== false

  return {
    formVersion: FORM_VERSION,
    section0: {
      clientId: s0?.clientId ?? null,
      customerName: s0?.customerName?.trim() ?? '',
      siteAddress: s0?.siteAddress?.trim() ?? '',
      dateOfVisit: s0?.visitDate || null,
      gpsLatitude: num(s0?.gpsLat),
      gpsLongitude: num(s0?.gpsLng),
      gpsAccuracy: num(s0?.gpsAccuracy),
      siteType: s0?.siteType ?? 'commercial',
    },
    section1: {
      contactPerson: text(s1?.contactPerson),
      phone: text(s1?.contactPhone),
      email: text(s1?.contactEmail),
      customerType: s1?.customerType ?? null,
      designation: text(s1?.designation),
      numberOfUnitsOrFlats: num(s1?.numberOfUnits),
      numberOfTowers: num(s1?.numberOfTowers),
    },
    section2: {
      ebServiceNumbers: (s2?.ebServiceNumbers ?? []).map(n => n.trim()).filter(Boolean),
      sanctionedLoadKw: num(s2?.sanctionedLoadKw),
      contractDemandKva: num(s2?.contractDemandKva),
      phaseType: s2?.phaseType === '1-phase' ? 'Single' : s2?.phaseType === '3-phase' ? 'Three' : null,
      monthlyBillRs: num(s2?.monthlyBillRs),
      tariffCategory: s2?.tariffCategory ?? null,
      tariffRateRsPerUnit: num(s2?.tariffRateRs),
      netMeteringAvailable: yesNo(s2?.netMetering),
      units24Months: num(s2?.history24MonthsUnits),
      amountPaid24Months: num(s2?.history24MonthsAmount),
    },
    section3: {
      installationType: s3?.installationType ?? null,
      availableAreaSqft: num(s3?.availableAreaSqft),
      roofCondition: s3?.roofCondition ?? null,
      orientation: s3?.orientation ?? null,
      tilt: s3?.tiltType ?? null,
      tiltAngleDeg: num(s3?.tiltAngleDeg),
      lengthFt: num(s3?.roofLengthFt),
      widthFt: num(s3?.roofWidthFt),
      obstructionsDescription: s3?.hasObstructions === true ? text(s3.obstructionsDescription) : s3?.hasObstructions === false ? 'None' : null,
      obstructionAreasSqft: s3?.hasObstructions === true ? (s3.obstructionAreas ?? []).map(a => a.areaSqft).filter(a => a > 0) : [],
      waterproofingStatus: text(s3?.waterproofingStatus),
      materialAccess: s3?.materialAccess ? s3.materialAccess.toLowerCase() : null,
    },
    section4: {
      shadowSources: shadeActive ? text(s4?.shadowSources) : null,
      shadowObserved: yesNo(s4?.shadowObserved),
      timeOfObservation: shadeActive ? text(s4?.timeOfObservation) : null,
      shadowAreaPercent: shadeActive ? num(s4?.shadowAreaPercent) : null,
      sunExposure8To10AmHours: band(s4?.sunHours8to10, s4?.sunExposure8to10, 2),
      sunExposure10AmTo2PmHours: band(s4?.sunHours10to2, s4?.sunExposure10to2, 4),
      sunExposure2To5PmHours: band(s4?.sunHours2to5, s4?.sunExposure2to5, 3),
      totalShadowFreeSunHours: sunHours,
    },
    section5: {
      mdbLocation: text(s5?.mdbLocation),
      roofToInverterDistanceM: num(s5?.roofToInverterDistanceM),
      inverterSpaceAvailable: text(s5?.inverterSpace),
      earthingPointsAvailable: s5?.earthingPoints != null ? `${s5.earthingPoints} points` : null,
      wifiAvailable: yesNo(s5?.wifiAvailable),
      ebMeterLocation: text(s5?.ebMeterLocation),
      acdbLocation: text(s5?.acdbLocation),
      cableRouteLengthsM: (s5?.cableRoutes ?? []).map(c => c.lengthM).filter(l => l > 0),
      earthPitLocation: text(s5?.earthPitLocation),
    },
    section6: {
      feasibilityRecommendedCapacityKw: o.overrideSystemSizeKw,
      mountingStructureType: text(s6?.mountingStructure),
      cableRouteFeasible: yesNo(s6?.cableRouteFeasible),
      structuralReinforcementNeeded: yesNo(s6?.structuralReinforcement),
      safetyAndAccessConstraints: text(s6?.safetyConstraints),
    },
    section7: {
      hasEbBillPhoto: !!s7?.checklist?.ebBill,
      hasIdProofPhoto: !!s7?.checklist?.idProof,
      hasRoofPhotos: !!s7?.checklist?.roofPhotos,
      hasPanelPhoto: !!s7?.checklist?.panelPhoto,
    },
    section8: {
      generalObservations: text(s8?.observations),
      specialRequirements: text(s8?.specialRequirements),
      risks: text(s8?.risks),
      customerRepName: text(s8?.customerRepName),
    },
    section9: {
      verdict: s9?.verdict || null,                    // only the engineer's own choice
      systemSizeKw: o.overrideSystemSizeKw,
      numberOfPanels: o.overrideNumberOfPanels,
      areaRequiredSqft: null,
      panelWp: num(s9?.panelWp),
      unitsPerMonth: null,
      tariffRate: num(s2?.tariffRateRs),
      monthlySavingsRs: o.overrideMonthlySavingsRs,
      annualSavingsRs: o.overrideMonthlySavingsRs != null ? round2(o.overrideMonthlySavingsRs * 12) : null,
      recommendationNote: text(s9?.recommendationNote),
      conditions: text(s9?.conditions),
      panelTechnology: text(s9?.panelTechnology),
      includeFinancials: s9?.includeFinancials ?? null,
    },
  }
}

export type BackendSurveyData = ReturnType<typeof sectionsToBackendData>

/** The numbers for the form: the same rules as the server, from what the phone holds. */
export function calculateSections(sections: SurveySections, overrides: SurveyOverrides | null | undefined, settings?: MathSettings): SurveyMath {
  return resolveSurvey(sectionsToBackendData(sections, overrides), overridesToBackend(sections, overrides), settings)
}

/** A survey from the API (GET /surveys/{id}, start, update). Only the fields the mapping reads. */
export interface ServerSurvey {
  id: string
  version?: number
  surveyRef?: string | null
  customerName?: string | null
  siteAddress?: string | null
  siteType?: string | null
  gpsLatitude?: number | null
  gpsLongitude?: number | null
  contactPerson?: string | null
  contactPhone?: string | null
  plannedVisitDate?: string | null
  customerRepName?: string | null
  engineerSignaturePath?: string | null
  customerSignaturePath?: string | null
  data?: Record<string, any> | null
  overrides?: Record<string, any> | null
  calculations?: Record<string, any> | null
}

/**
 * The server's survey as phone sections. `prev` (the phone's own copy, if any) keeps details the server does not store:
 * cable-route and obstruction labels, the engineer's display name and the per-window sunlight entries when the total
 * did not change.
 */
export function backendToSections(s: ServerSurvey, engineerName: string, prev?: SurveySections | null, today = ''): { sections: SurveySections; overrides: SurveyOverrides } {
  const d = withoutLegacyFillers(s.data ?? {}) as NonNullable<ServerSurvey['data']>   // an older version's 550 Wp / 4 h defaults load blank
  const d0 = d.section0 ?? {}, d1 = d.section1 ?? {}, d2 = d.section2 ?? {}, d3 = d.section3 ?? {}, d4 = d.section4 ?? {}
  const d5 = d.section5 ?? {}, d6 = d.section6 ?? {}, d7 = d.section7 ?? {}, d8 = d.section8 ?? {}, d9 = d.section9 ?? {}
  const o = s.overrides ?? {}
  const recommended = initialRecommendedKw({ data: d, overrides: o, calculations: s.calculations })

  const lengths: number[] = Array.isArray(d5.cableRouteLengthsM) ? d5.cableRouteLengthsM : []
  const prevRoutes = prev?.section5?.cableRoutes?.filter(r => r.lengthM > 0) ?? []
  const areas: number[] = Array.isArray(d3.obstructionAreasSqft) ? d3.obstructionAreasSqft : []
  const prevAreas = prev?.section3?.obstructionAreas?.filter(a => a.areaSqft > 0) ?? []
  const obstructionText: string | null = d3.obstructionsDescription ?? null
  const hasObstructions = obstructionText === 'None' ? false : obstructionText || areas.length > 0 ? true : null

  const total = num(d4.totalShadowFreeSunHours)
  const w1 = num(d4.sunExposure8To10AmHours), w2 = num(d4.sunExposure10AmTo2PmHours), w3 = num(d4.sunExposure2To5PmHours)
  const windowsKnown = w1 != null || w2 != null || w3 != null
  const prevWindowsTotal = prev ? shadowFreeSunHours({ ...prev.section4, sunHoursTotal: null }) : null
  const keepPrevWindows = prev != null && prevWindowsTotal != null && total != null && prevWindowsTotal === total

  const earthing = typeof d5.earthingPointsAvailable === 'string' ? /^(\d+)/.exec(d5.earthingPointsAvailable) : null

  const sections: SurveySections = {
    section0: {
      engineerName,
      customerName: d0.customerName ?? s.customerName ?? '',
      siteAddress: d0.siteAddress ?? s.siteAddress ?? '',
      visitDate: d0.dateOfVisit ?? s.plannedVisitDate ?? today,
      gpsLat: num(d0.gpsLatitude) ?? num(s.gpsLatitude),
      gpsLng: num(d0.gpsLongitude) ?? num(s.gpsLongitude),
      gpsAccuracy: num(d0.gpsAccuracy),
      siteType: (oneOf(d0.siteType ?? s.siteType, ['gated_community', 'commercial', 'industrial', 'maintenance'] as const) ?? 'commercial') as SiteType,
      clientId: d0.clientId ?? null,
    },
    section1: {
      contactPerson: d1.contactPerson ?? s.contactPerson ?? '',
      contactPhone: d1.phone ?? s.contactPhone ?? '',
      contactEmail: d1.email ?? '',
      customerType: oneOf(d1.customerType, ['Residential', 'Commercial', 'Industrial'] as const) as CustomerType | null,
      designation: d1.designation ?? '',
      numberOfUnits: num(d1.numberOfUnitsOrFlats),
      numberOfTowers: num(d1.numberOfTowers),
    },
    section2: {
      ebServiceNumbers: Array.isArray(d2.ebServiceNumbers) && d2.ebServiceNumbers.length > 0 ? d2.ebServiceNumbers : [''],
      sanctionedLoadKw: num(d2.sanctionedLoadKw),
      contractDemandKva: num(d2.contractDemandKva),
      phaseType: (d2.phaseType === 'Single' ? '1-phase' : d2.phaseType === 'Three' ? '3-phase' : null) as PhaseType | null,
      monthlyBillRs: num(d2.monthlyBillRs),
      tariffCategory: oneOf(d2.tariffCategory, ['LT-1', 'LT-2', 'LT-3', 'HT'] as const) as TariffCategory | null,
      netMetering: fromYesNo(d2.netMeteringAvailable),
      history24MonthsUnits: num(d2.units24Months),
      history24MonthsAmount: num(d2.amountPaid24Months),
      tariffRateRs: num(d2.tariffRateRsPerUnit),
    },
    section3: {
      installationType: oneOf(d3.installationType, ['RCC', 'Sheet', 'Ground', 'Car Park'] as const) as InstallationType | null,
      availableAreaSqft: num(d3.availableAreaSqft),
      roofCondition: oneOf(d3.roofCondition, ['Good', 'Moderate', 'Needs Repair'] as const) as RoofCondition | null,
      orientation: oneOf(d3.orientation, ['South', 'North', 'East', 'West', 'South-East', 'South-West'] as const) as RoofOrientation | null,
      tiltType: oneOf(d3.tilt, ['Flat', 'Sloped'] as const) as TiltType | null,
      tiltAngleDeg: num(d3.tiltAngleDeg),
      hasObstructions,
      roofLengthFt: num(d3.lengthFt),
      roofWidthFt: num(d3.widthFt),
      obstructionAreas: areas.map((a, i) => ({ description: prevAreas[i]?.areaSqft === a ? prevAreas[i].description : '', areaSqft: a })),
      waterproofingStatus: d3.waterproofingStatus ?? '',
      materialAccess: oneOf(d3.materialAccess, ['Lift', 'Stairs', 'Crane'] as const) as MaterialAccess | null,
      obstructionsDescription: obstructionText && obstructionText !== 'None' && obstructionText !== 'Obstructions recorded' ? obstructionText : '',
    },
    section4: {
      shadowObserved: fromYesNo(d4.shadowObserved),
      shadowSources: d4.shadowSources && d4.shadowSources !== 'None' ? d4.shadowSources : '',
      timeOfObservation: d4.timeOfObservation ?? '',
      shadowAreaPercent: num(d4.shadowAreaPercent),
      sunExposure8to10: false,
      sunExposure10to2: false,
      sunExposure2to5: false,
      sunHours8to10: keepPrevWindows ? prev!.section4.sunHours8to10 ?? null : w1,
      sunHours10to2: keepPrevWindows ? prev!.section4.sunHours10to2 ?? null : w2,
      sunHours2to5: keepPrevWindows ? prev!.section4.sunHours2to5 ?? null : w3,
      sunHoursTotal: keepPrevWindows || windowsKnown ? null : total,
    },
    section5: {
      mdbLocation: d5.mdbLocation ?? '',
      roofToInverterDistanceM: num(d5.roofToInverterDistanceM),
      inverterSpace: d5.inverterSpaceAvailable ?? '',
      earthingPoints: earthing ? Number(earthing[1]) : null,
      wifiAvailable: fromYesNo(d5.wifiAvailable),
      ebMeterLocation: d5.ebMeterLocation ?? '',
      acdbLocation: d5.acdbLocation ?? '',
      cableRoutes: lengths.map((l, i) => ({ label: prevRoutes[i]?.lengthM === l ? prevRoutes[i].label : `Route ${i + 1}`, lengthM: l })),
      earthPitLocation: d5.earthPitLocation ?? '',
    },
    section6: {
      recommendedCapacityKw: recommended,
      mountingStructure: d6.mountingStructureType ?? '',
      cableRouteFeasible: fromYesNo(d6.cableRouteFeasible),
      structuralReinforcement: fromYesNo(d6.structuralReinforcementNeeded),
      safetyConstraints: d6.safetyAndAccessConstraints ?? '',
    },
    section7: {
      checklist: { ebBill: !!d7.hasEbBillPhoto, idProof: !!d7.hasIdProofPhoto, roofPhotos: !!d7.hasRoofPhotos, panelPhoto: !!d7.hasPanelPhoto },
    },
    section8: {
      observations: d8.generalObservations ?? '',
      specialRequirements: d8.specialRequirements ?? '',
      risks: d8.risks ?? '',
      engineerSignatureDate: prev?.section8?.engineerSignatureDate ?? null,
      customerSignatureDate: prev?.section8?.customerSignatureDate ?? null,
      engineerSigned: !!s.engineerSignaturePath,
      customerSigned: !!s.customerSignaturePath,
      customerRepName: d8.customerRepName ?? s.customerRepName ?? '',
    },
    section9: {
      verdict: (oneOf(d9.verdict, ['FEASIBLE', 'CONDITIONAL', 'NOT_FEASIBLE'] as const) as SurveyVerdict | null),
      systemSizeKw: recommended,
      numberOfPanels: num(o.overrideNumberOfPanels),
      panelWp: num(d9.panelWp),
      areaRequiredSqft: null,
      monthlyGenerationUnits: null,
      monthlySavingsRs: num(o.overrideMonthlySavingsRs),
      annualSavingsRs: null,
      recommendationNote: d9.recommendationNote ?? '',
      conditions: d9.conditions ?? '',
      panelTechnology: d9.panelTechnology ?? null,
      includeFinancials: typeof d9.includeFinancials === 'boolean' ? d9.includeFinancials : null,
    },
  }
  const overrides: SurveyOverrides = {
    capacityKw: recommended,
    numberOfPanels: num(o.overrideNumberOfPanels),
    monthlySavingsRs: num(o.overrideMonthlySavingsRs),
    overrideReason: o.overrideReason ?? null,
  }
  return { sections, overrides }
}

/** { data, overrides } exactly as the phone would send them: the shape compared by the three-way merge. */
export function toWire(sections: SurveySections, overrides: SurveyOverrides | null | undefined) {
  return { data: sectionsToBackendData(sections, overrides), overrides: overridesToBackend(sections, overrides) }
}
