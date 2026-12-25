import type { SurveyMath } from './surveyMath'

export const SITE_TYPES = ['commercial', 'independent_house', 'gated_community', 'industrial', 'maintenance'] as const
export type SiteType = (typeof SITE_TYPES)[number]
export type CustomerType = 'Residential' | 'Commercial' | 'Industrial'
export type PhaseType = '1-phase' | '3-phase'
/** TNEB tariff codes: LA1A domestic, LA1D domestic common service, LM51 commercial, HT1 industrial. */
export const TARIFF_CATEGORIES = ['LA1A', 'LA1D', 'LM51', 'HT1'] as const
/** Offered up to app 1.2.1. No longer offered, but surveys that already have one keep it. */
export const OLD_TARIFF_CATEGORIES = ['LT-1', 'LT-2', 'LT-3', 'HT'] as const
export type TariffCategory = (typeof TARIFF_CATEGORIES)[number] | (typeof OLD_TARIFF_CATEGORIES)[number]
export type InstallationType = 'RCC' | 'Sheet' | 'Ground' | 'Car Park'
export type RoofCondition = 'Good' | 'Moderate' | 'Needs Repair'
export const ROOF_ORIENTATIONS = ['South', 'North', 'East', 'West', 'South-East', 'South-West', 'South-North'] as const
export type RoofOrientation = (typeof ROOF_ORIENTATIONS)[number]
export type TiltType = 'Flat' | 'Sloped'
export type MaterialAccess = 'Lift' | 'Stairs' | 'Crane'
export type SurveyVerdict = 'FEASIBLE' | 'CONDITIONAL' | 'NOT_FEASIBLE'
export type SurveyStatus = 'assigned' | 'draft' | 'submitted' | 'reviewed' | 'proposal_sent' | 'won' | 'lost'

export interface AssignedSurveyTask {
  id: string
  surveyRef: string
  status: SurveyStatus
  engineerId: string
  engineerName?: string
  assignedEngineerId?: string
  assignedEngineerName?: string
  assignedByUserId?: string
  assignedByUserName?: string
  assignedAt?: string
  customerType?: 'Commercial' | 'Individual' | string
  companyName?: string
  contactPerson?: string
  contactPhone?: string
  siteAddress?: string
  cityArea?: string
  googleMapsUrl?: string
  gpsLatitude?: number | null
  gpsLongitude?: number | null
  siteType?: SiteType | string
  plannedVisitDate?: string
  assignmentNotes?: string
  createdAt: string
  updatedAt: string
  version?: number
  recommendedSystemSizeKw?: number | null
}

export interface ObstructionAreaItem {
  description: string
  areaSqft: number
}

export interface CableRouteItem {
  label: string
  lengthM: number
}

export interface SurveySection0 {
  engineerName: string
  customerName: string
  siteAddress: string
  visitDate: string
  gpsLat: number | null
  gpsLng: number | null
  gpsAccuracy?: number | null       // metres, only when the phone reported it
  siteType: SiteType
  clientId: string | null
}

export interface SurveySection1 {
  contactPerson: string
  contactPhone: string
  contactEmail: string
  customerType: CustomerType | null
  designation: string
  numberOfUnits: number | null
  numberOfTowers: number | null
}

export interface SurveySection2 {
  ebServiceNumbers: string[]
  sanctionedLoadKw: number | null
  contractDemandKva: number | null
  phaseType: PhaseType | null
  monthlyBillRs: number | null
  tariffCategory: TariffCategory | null
  netMetering: boolean | null
  history24MonthsUnits: number | null
  history24MonthsAmount: number | null
  tariffRateRs?: number | null      // ₹ per unit from the bill; the only tariff used for savings estimates (never a default)
}

export interface SurveySection3 {
  installationType: InstallationType | null
  availableAreaSqft: number | null
  roofCondition: RoofCondition | null
  orientation: RoofOrientation | null
  tiltType: TiltType | null
  tiltAngleDeg: number | null
  hasObstructions: boolean | null   // null = not answered; rows count only when true
  roofLengthFt: number | null
  roofWidthFt: number | null
  obstructionAreas: ObstructionAreaItem[]
  waterproofingStatus: string
  materialAccess: MaterialAccess | null
  obstructionsDescription?: string  // what the obstructions are (water tank, lift room…)
}

export interface SurveySection4 {
  shadowObserved: boolean | null    // null = not answered; false (No) clears the shade values
  shadowSources: string
  timeOfObservation: string
  shadowAreaPercent: number | null
  sunExposure8to10: boolean
  sunExposure10to2: boolean
  sunExposure2to5: boolean
  // Sunny hours entered per band (0–2, 0–4, 0–3). When any is entered they replace the yes/no bands above.
  sunHours8to10?: number | null
  sunHours10to2?: number | null
  sunHours2to5?: number | null
  /** A total entered elsewhere (e.g. the office) without the three windows. */
  sunHoursTotal?: number | null
}

export interface SurveySection5 {
  mdbLocation: string
  roofToInverterDistanceM: number | null
  inverterSpace: string
  earthingPoints: number | null
  wifiAvailable: boolean | null
  ebMeterLocation: string
  acdbLocation: string
  cableRoutes: CableRouteItem[]
  earthPitLocation: string
}

export interface SurveySection6 {
  /** Mirror of overrides.capacityKw (the one Recommended capacity field); older drafts kept it only here. */
  recommendedCapacityKw: number | null
  mountingStructure: string
  cableRouteFeasible: boolean | null
  structuralReinforcement: boolean | null
  safetyConstraints: string
}

export interface SurveySection7Checklist {
  ebBill: boolean
  idProof: boolean
  roofPhotos: boolean
  panelPhoto: boolean
}

export interface SurveySection7 {
  checklist: SurveySection7Checklist
}

export interface SurveySection8 {
  observations: string
  specialRequirements: string
  risks: string
  engineerSignatureDate: string | null
  customerSignatureDate: string | null
  engineerSigned: boolean
  customerSigned: boolean
  customerRepName?: string          // the person who signs for the customer
}

export interface SurveySection9 {
  verdict: SurveyVerdict | null
  systemSizeKw: number | null
  numberOfPanels: number | null
  panelWp: number | null
  areaRequiredSqft: number | null
  monthlyGenerationUnits: number | null
  monthlySavingsRs: number | null
  annualSavingsRs: number | null
  recommendationNote: string
  conditions: string
  panelTechnology?: string | null   // optional, e.g. "TOPCon bifacial"
  includeFinancials?: boolean | null // show savings estimates in the report (off on the basic study)
}

export interface SurveySections {
  section0: SurveySection0
  section1: SurveySection1
  section2: SurveySection2
  section3: SurveySection3
  section4: SurveySection4
  section5: SurveySection5
  section6: SurveySection6
  section7: SurveySection7
  section8: SurveySection8
  section9: SurveySection9
}

/** What a person entered: the recommendation (blank = Pending), panel count and monthly savings. */
export interface SurveyOverrides {
  capacityKw: number | null
  numberOfPanels: number | null
  monthlySavingsRs?: number | null
  overrideReason: string | null
}

/** The survey numbers (same shape as the API's calculations). */
export type SurveyCalculations = SurveyMath

export interface SurveyPhotoLocal {
  id: string
  localUri: string
  remoteUrl?: string | null
  section: string
  caption?: string | null
  latitude?: number | null
  longitude?: number | null
  capturedAt: string
  pending: number // 1 = pending upload, 0 = uploaded
  serverId?: string | null // id of the uploaded photo on the server (needed to delete it there)
  /** Last upload error (the photo stays pending: retry or remove it). */
  error?: string | null
}

/** reassigned = the server refused this account (the survey was handed to someone else): kept on the phone, never sent. */
export type SurveyDraftSyncState = 'local' | 'syncing' | 'synced' | 'submitting' | 'submitted' | 'failed' | 'conflict' | 'reassigned'

export interface SurveyDraft {
  localId: string
  ownerUserId: string | null
  serverId: string | null
  surveyNumber: string | null
  customerName: string
  siteAddress: string
  sections: SurveySections
  overrides: SurveyOverrides
  calculations: SurveyCalculations | null
  version: number
  dirty: number
  editSeq: number
  syncState: SurveyDraftSyncState
  engineerSigUri: string | null
  engineerSigPending: number
  customerSigUri: string | null
  customerSigPending: number
  photos: SurveyPhotoLocal[]
  submitRequested: number
  lastError: string | null
  attempts: number
  nextAttemptAt: string | null
  localUpdatedAt: string
  createdAt: string
  /** Server photo ids removed on the phone, still to be deleted on the server. */
  pendingPhotoDeletes?: string[]
  /** 1 = the engineer chose "Send my version" after a conflict: their values win where they entered one. */
  forceOverwrite?: number
  /** The survey as the server last confirmed it ({ data, overrides } JSON): the base of a three-way merge on 409. */
  serverBase?: string | null
  /** 1 = the assigned task was opened offline: POST /start is replayed before any other upload. */
  startPending?: number
}

/** Today in the phone's own time zone (yyyy-MM-dd), not UTC. */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * A new, empty survey. Everything not seen on site is null / empty: no assumed tariff, phase, roof, shade, panel or
 * verdict. Only the visit date (today) and the site type (needed by the server) are filled.
 */
export function defaultSurveySections(engineerName = ''): SurveySections {
  return {
    section0: { engineerName, customerName: '', siteAddress: '', visitDate: localDate(), gpsLat: null, gpsLng: null, gpsAccuracy: null, siteType: 'commercial', clientId: null },
    section1: { contactPerson: '', contactPhone: '', contactEmail: '', customerType: null, designation: '', numberOfUnits: null, numberOfTowers: null },
    section2: { ebServiceNumbers: [''], sanctionedLoadKw: null, contractDemandKva: null, phaseType: null, monthlyBillRs: null, tariffCategory: null, netMetering: null, history24MonthsUnits: null, history24MonthsAmount: null, tariffRateRs: null },
    section3: { installationType: null, availableAreaSqft: null, roofCondition: null, orientation: null, tiltType: null, tiltAngleDeg: null, hasObstructions: null, roofLengthFt: null, roofWidthFt: null, obstructionAreas: [], waterproofingStatus: '', materialAccess: null },
    section4: { shadowObserved: null, shadowSources: '', timeOfObservation: '', shadowAreaPercent: null, sunExposure8to10: false, sunExposure10to2: false, sunExposure2to5: false, sunHours8to10: null, sunHours10to2: null, sunHours2to5: null },
    section5: { mdbLocation: '', roofToInverterDistanceM: null, inverterSpace: '', earthingPoints: null, wifiAvailable: null, ebMeterLocation: '', acdbLocation: '', cableRoutes: [], earthPitLocation: '' },
    section6: { recommendedCapacityKw: null, mountingStructure: '', cableRouteFeasible: null, structuralReinforcement: null, safetyConstraints: '' },
    section7: { checklist: { ebBill: false, idProof: false, roofPhotos: false, panelPhoto: false } },
    section8: { observations: '', specialRequirements: '', risks: '', engineerSignatureDate: null, customerSignatureDate: null, engineerSigned: false, customerSigned: false },
    section9: { verdict: null, systemSizeKw: null, numberOfPanels: null, panelWp: null, areaRequiredSqft: null, monthlyGenerationUnits: null, monthlySavingsRs: null, annualSavingsRs: null, recommendationNote: '', conditions: '', panelTechnology: null, includeFinancials: null },
  }
}
