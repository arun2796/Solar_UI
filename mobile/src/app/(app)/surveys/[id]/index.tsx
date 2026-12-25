import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { accessToken } from '../../../../lib/auth'
import { config } from '../../../../lib/config'
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { SignaturePad } from '../../../../components/SignaturePad'
import { DateField } from '../../../../components/DateField'
import { Button, Card, Field, Input, Loading, NotFound, NumberInput, Screen, StateBadge } from '../../../../components/ui'
import { surveyDrafts } from '../../../../db'
import { useSurveyDraft } from '../../../../forms/useSurveyDraft'
import { captureOrPickPhoto, getCurrentGps } from '../../../../lib/photoService'
import { calculateSections, recommendedKwOf } from '../../../../lib/surveyMapping'
import { explainEstimate, fmt, PANEL_WP_OPTIONS, SUGGESTED_PANEL_WP } from '../../../../lib/surveyMath'
import { categoryTariffHint, currentMathSettings, PHOTO_LABELS, suggestedPhotos } from '../../../../lib/surveySettings'
import { ROOF_ORIENTATIONS, SITE_TYPES, TARIFF_CATEGORIES } from '../../../../lib/surveyTypes'
import type {
  CableRouteItem, CustomerType, InstallationType, MaterialAccess, ObstructionAreaItem, PhaseType, RoofCondition, RoofOrientation,
  SiteType, SurveyPhotoLocal, SurveyVerdict, TariffCategory, TiltType,
} from '../../../../lib/surveyTypes'
import { keepMyVersion, scheduleSurveySync, takeServerVersion } from '../../../../sync/surveySyncEngine'
import { colors, font, space } from '../../../../theme'
import NewSurveyScreen from '../new'

/* Quick site study: the basic details come first and are enough to Finish. Everything else is optional and sits in
 * collapsible groups (the eight sections of the client's reference layout). Nothing unanswered is ever filled in. */

const GROUPS = ['Customer & contact', 'Electricity connection', 'Roof / installation area', 'Shadow analysis', 'Electrical infrastructure',
  'Feasibility, panels & savings', 'Documents & photos', 'Remarks & signatures'] as const

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`
const isIsoDate = (v: string | null | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

export default function SurveyFormScreen() {
  const router = useRouter()
  const nav = useNavigation()
  const params = useLocalSearchParams<{ id?: string | string[] }>()
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id
  const [createdId, setCreatedId] = useState<string | null>(null)
  const id = createdId || rawId || ''

  const scrollRef = useRef<any>(null)
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [showEstimate, setShowEstimate] = useState(false)
  const [customWp, setCustomWp] = useState(false)
  // "Saved hh:mm" only while the form's content equals what was saved (compared by value: a reload after the sync
  // gives new objects with the same content); any later edit shows "Save draft" again
  const [saved, setSaved] = useState<{ at: string; content: string } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [drawing, setDrawing] = useState(false)

  const { draft, loading, locked, sections, overrides, photos, setSection, setOverrides, setSignature, addPhoto, removePhoto, flush, reload } = useSurveyDraft(id)

  const saveExitRef = useRef<() => void>(() => {})
  useEffect(() => {
    saveExitRef.current = () => { void (async () => { await flush(); scheduleSurveySync(200); router.replace('/(app)/site-surveys') })() }
  }, [flush, router])

  useEffect(() => {
    nav.setOptions({
      title: 'Site survey',
      headerRight: () => draft && !locked ? (
        <Pressable accessibilityRole="button" onPress={() => saveExitRef.current()} hitSlop={12} style={{ paddingHorizontal: 8, paddingVertical: 6 }}>
          <Text style={{ color: colors.onPrimary, fontWeight: '800', fontSize: font.base }}>Save & exit</Text>
        </Pressable>
      ) : null,
    })
  }, [nav, draft, locked])

  // Live numbers from what is entered (same rules as the server); a settings refresh changes only the estimate.
  const calc = useMemo(() => (sections ? calculateSections(sections, overrides, currentMathSettings()) : null), [sections, overrides])

  if (id === 'new') {
    return <NewSurveyScreen onCreated={newId => { setCreatedId(newId); router.replace(`/(app)/surveys/${newId}`) }} />
  }
  if (loading) return <Loading />
  if (!draft || !sections || !calc) {
    return <NotFound text="This survey is not on this phone for your account." onBack={() => router.replace('/(app)/site-surveys')} />
  }

  const s0 = sections.section0, s1 = sections.section1, s2 = sections.section2, s3 = sections.section3, s4 = sections.section4
  const s5 = sections.section5, s6 = sections.section6, s7 = sections.section7, s8 = sections.section8, s9 = sections.section9
  const recommendedKw = recommendedKwOf(sections, overrides)
  const settings = currentMathSettings()

  const hasPhoto = (tag: string) => photos.some(p => p.section === tag)
  const suggested = suggestedPhotos(s0.siteType)
  // a survey saved with an old category (LT-1, HT…) still shows it, next to the current ones
  const tariffOptions = TARIFF_CATEGORIES.some(c => c === s2.tariffCategory) || !s2.tariffCategory ? TARIFF_CATEGORIES : [...TARIFF_CATEGORIES, s2.tariffCategory]
  const filled = (v: unknown) => v != null && v !== '' && !(Array.isArray(v) && v.every(x => !x))
  const groupHasDetails = [
    [s1.contactPerson, s1.contactPhone, s1.contactEmail, s1.customerType, s1.designation, s1.numberOfUnits, s1.numberOfTowers, s0.gpsLat].some(filled),
    [s2.ebServiceNumbers, s2.sanctionedLoadKw, s2.contractDemandKva, s2.phaseType, s2.monthlyBillRs, s2.tariffCategory, s2.netMetering, s2.history24MonthsUnits, s2.tariffRateRs].some(filled) || hasPhoto('eb_bill'),
    [s3.installationType, s3.availableAreaSqft, s3.roofLengthFt, s3.roofCondition, s3.orientation, s3.tiltType, s3.hasObstructions, s3.waterproofingStatus, s3.materialAccess].some(filled) || hasPhoto('roof'),
    [s4.shadowObserved, s4.shadowSources, s4.shadowAreaPercent, s4.sunHours8to10, s4.sunHours10to2, s4.sunHours2to5, s4.sunHoursTotal].some(filled) || hasPhoto('shadow'),
    [s5.mdbLocation, s5.roofToInverterDistanceM, s5.inverterSpace, s5.earthingPoints, s5.wifiAvailable, s5.ebMeterLocation, s5.acdbLocation, s5.earthPitLocation].some(filled) || s5.cableRoutes.length > 0,
    [s6.mountingStructure, s6.cableRouteFeasible, s6.structuralReinforcement, s6.safetyConstraints, s9.panelWp, overrides?.numberOfPanels, overrides?.monthlySavingsRs, s9.verdict, s9.recommendationNote].some(filled),
    Object.values(s7.checklist).some(Boolean) || photos.length > 0,
    [s8.specialRequirements, s8.risks, s8.customerRepName].some(filled) || !!draft.engineerSigUri || !!draft.customerSigUri || !!s8.engineerSigned || !!s8.customerSigned,
  ]
  const basicMissing = [
    !s0.customerName?.trim() && 'Customer name',
    !s0.siteAddress?.trim() && 'Site address',
    !isIsoDate(s0.visitDate) && 'Visit date',
  ].filter(Boolean) as string[]

  const toggleGroup = (n: number) => setOpen(prev => { const next = new Set(prev); if (next.has(n)) next.delete(n); else next.add(n); return next })
  const set = setSection

  const handlePhotoAction = async (sectionTag: string, source: 'camera' | 'library') => {
    if (locked) return
    try {
      const captured = await captureOrPickPhoto({ source, section: sectionTag, surveyNumber: draft.surveyNumber, gps: s0.gpsLat && s0.gpsLng ? { lat: s0.gpsLat, lng: s0.gpsLng } : null })
      if (!captured) return
      await addPhoto(captured)
      const tick = ({ eb_bill: 'ebBill', roof: 'roofPhotos', panel_mdb: 'panelPhoto', eb_meter: 'panelPhoto', id_proof: 'idProof' } as Record<string, string>)[sectionTag]
      if (tick) set('section7', { checklist: { ...s7.checklist, [tick]: true } })
    } catch (e: any) {
      Alert.alert('Photo not attached', e?.message || 'Could not attach the photo. Try again.')
    }
  }

  const retryPhoto = async (p: SurveyPhotoLocal) => {
    await surveyDrafts.markPhotoError(draft.localId, p.id, null)
    await surveyDrafts.patch(draft.localId, { syncState: 'local' })
    scheduleSurveySync(0)
    await reload()
  }

  const saveDraft = async () => {
    await flush()
    scheduleSurveySync(200)
    setSaved({ at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }), content: JSON.stringify([sections, overrides]) })
  }

  const finish = async () => {
    if (locked) return
    if (basicMissing.length > 0) {
      Alert.alert('Basic details needed', `Enter ${basicMissing.join(', ')} to finish. Everything else is optional.`)
      scrollRef.current?.scrollTo({ y: 0, animated: true })
      return
    }
    const blanks = GROUPS.filter((_, i) => !groupHasDetails[i]).length
    Alert.alert('Finish survey?',
      `The survey will be locked and the report created.${recommendedKw == null ? ' Recommended capacity is blank and will show as "Pending".' : ''}${blanks ? ` ${blanks} optional section(s) are empty and stay blank.` : ''} It is final once the server confirms it.`,
      [
        { text: 'Keep editing', style: 'cancel' },
        {
          text: 'Finish survey',
          onPress: async () => {
            setSubmitting(true)
            try {
              await flush()
              await surveyDrafts.patch(draft.localId, { submitRequested: 1, syncState: 'submitting', lastError: null })
              scheduleSurveySync(100)
              router.replace(`/(app)/surveys/${draft.localId}/success`)
            } catch (e: any) {
              Alert.alert('Not finished', e?.message || 'Could not finish the survey. Your work is saved on the phone.')
            } finally {
              setSubmitting(false)
            }
          },
        },
      ])
  }

  const yesNo = (value: boolean | null | undefined, onChange: (v: boolean | null) => void) => (
    <ChipChoice value={value == null ? null : value ? 'Yes' : 'No'} options={['Yes', 'No']} disabled={locked} onChange={v => onChange(v == null ? null : v === 'Yes')} />
  )

  const photoBlock = (tag: string, title: string) => (
    <View style={{ marginTop: space.sm }}>
      <Text style={{ fontWeight: '700', marginBottom: space.xs }}>{title} <Text style={styles.optional}>(optional)</Text></Text>
      <PhotoSectionView sectionTag={tag} photos={photos} surveyServerId={draft.serverId} locked={locked} onCapture={src => handlePhotoAction(tag, src)} onRemove={removePhoto} onRetry={retryPhoto} />
    </View>
  )

  const panelChosen = s9.panelWp != null
  const suggestedPanels = calc.suggestedNumberOfPanels
  const enteredPanels = overrides?.numberOfPanels ?? null

  return (
    <Screen
      scrollRef={scrollRef}
      scrollEnabled={!drawing}
      footer={locked ? (
        draft.syncState === 'reassigned'
          ? <Button title="Back to surveys" variant="secondary" onPress={() => router.replace('/(app)/site-surveys')} />
          : <Button title="Survey finished · view report" onPress={() => router.push(`/(app)/surveys/${draft.localId}/success`)} />
      ) : (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title={saved && saved.content === JSON.stringify([sections, overrides]) ? `Saved ${saved.at}` : 'Save draft'} variant="secondary" onPress={saveDraft} style={{ flex: 1 }} />
          <Button title={submitting ? 'Finishing…' : 'Finish survey ✓'} loading={submitting} onPress={finish} style={{ flex: 1.3 }} />
        </View>
      )}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.sm }}>
        <Text style={{ color: colors.muted, fontSize: font.small, flex: 1 }}>
          {draft.surveyNumber ? `${draft.surveyNumber} · ` : ''}{groupHasDetails.filter(Boolean).length} of {GROUPS.length} optional sections have details
        </Text>
        <StateBadge state={draft.syncState} />
      </View>

      {!!draft.lastError && (
        <View style={[styles.warnBanner, draft.syncState === 'reassigned' && { borderColor: colors.danger, backgroundColor: colors.defectSoft }]}>
          <Text style={styles.warnText}>{draft.lastError}</Text>
          {draft.syncState === 'conflict' && (
            <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
              <Button title="Send my version" variant="secondary" style={{ flex: 1 }} onPress={() => void keepMyVersion(draft.localId).then(reload)} />
              <Button title="Use office version" variant="secondary" style={{ flex: 1 }}
                onPress={() => Alert.alert('Use the office version?', 'Your unsent changes to this survey will be replaced by the server copy.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Use office version', style: 'destructive', onPress: () => void takeServerVersion(draft.localId).then(reload).catch(e => Alert.alert('Not loaded', e?.message ?? 'Try again when online.')) },
                ])} />
            </View>
          )}
        </View>
      )}

      {/* ------------------------------------------------------------ BASIC DETAILS (enough to finish) */}
      <Card style={{ borderColor: colors.primary, borderWidth: 1.5 }}>
        <Text style={styles.cardTitle}>Basic details</Text>
        <Field label="Sales engineer (your login)">
          <Input value={s0.engineerName} editable={false} />
        </Field>
        <Field label="Customer name *">
          <Input value={s0.customerName} editable={!locked} placeholder="e.g. VGN Stafford" onChangeText={t => set('section0', { customerName: t })} />
        </Field>
        <Field label="Site address *">
          <Input value={s0.siteAddress} editable={!locked} multiline placeholder="Street, area and pincode" onChangeText={t => set('section0', { siteAddress: t })} />
        </Field>
        <Field label="Visit date *">
          <DateField value={s0.visitDate || null} editable={!locked} onChange={v => set('section0', { visitDate: v ?? '' })} />
        </Field>
        <Field label="Recommended capacity (kW)" hint={recommendedKw == null ? 'Blank = Pending. Optional.' : undefined}>
          <NumberInput value={recommendedKw} editable={!locked} placeholder="Pending" onChange={v => setOverrides({ capacityKw: v })} />
        </Field>
        <Pressable accessibilityRole="button" onPress={() => setShowEstimate(v => !v)} style={{ paddingVertical: 6 }}>
          <Text style={{ color: colors.primary, fontWeight: '700' }}>{showEstimate ? '▾ Hide estimate' : '▸ Show estimate'}</Text>
        </Pressable>
        {showEstimate && (
          <View style={styles.estimateBox}>
            {explainEstimate(calc, settings).map((line, i) => <Text key={i} style={{ fontSize: font.small, color: colors.text, marginBottom: 2 }}>{line}</Text>)}
            <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4 }}>From the bills and roof area in the sections below, with the office settings. It is only a suggestion.</Text>
            {calc.estimatedSystemSizeKw != null && !locked && (
              <Button title={`Use estimate (${fmt(calc.estimatedSystemSizeKw)} kW)`} variant="secondary" style={{ marginTop: space.sm }}
                onPress={() => setOverrides({ capacityKw: calc.estimatedSystemSizeKw })} />
            )}
          </View>
        )}
        <Field label="Remarks">
          <Input value={s8.observations} editable={!locked} multiline placeholder="What you saw on site (optional)" onChangeText={t => set('section8', { observations: t })} />
        </Field>
      </Card>

      {(calc.roofWarnings.length > 0 || calc.shadowWarnings.length > 0) && (
        <View style={styles.warnBanner}>
          {calc.roofWarnings.map((w, i) => <Text key={`r${i}`} style={styles.warnText}><Text style={styles.warnTitle}>! Roof capacity: </Text>{w}</Text>)}
          {calc.shadowWarnings.map((w, i) => <Text key={`s${i}`} style={styles.warnText}><Text style={styles.warnTitle}>! Shadow risk: </Text>{w}</Text>)}
        </View>
      )}

      <Text style={{ fontWeight: '800', fontSize: font.base, marginTop: space.sm, marginBottom: space.xs, color: colors.muted }}>More details (all optional)</Text>

      {/* 1 ------------------------------------------------------------ CUSTOMER & CONTACT */}
      <Group n={0} title={GROUPS[0]} done={groupHasDetails[0]} open={open.has(0)} onToggle={toggleGroup}>
        <Field label="Contact person"><Input value={s1.contactPerson} editable={!locked} placeholder="e.g. Ramesh Kumar" onChangeText={t => set('section1', { contactPerson: t })} /></Field>
        <Field label="Phone (10 digits)" error={s1.contactPhone && !/^[6-9]\d{9}$/.test(s1.contactPhone) ? 'Check the number: 10 digits starting with 6-9' : undefined}>
          <Input value={s1.contactPhone} editable={!locked} keyboardType="phone-pad" maxLength={10} placeholder="9876543210" onChangeText={t => set('section1', { contactPhone: t })} />
        </Field>
        <Field label="Email" error={s1.contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s1.contactEmail) ? 'Check the email address' : undefined}>
          <Input value={s1.contactEmail} editable={!locked} keyboardType="email-address" placeholder="customer@example.com" onChangeText={t => set('section1', { contactEmail: t })} />
        </Field>
        <Field label="Type of customer">
          <ChipChoice value={s1.customerType} options={['Residential', 'Commercial', 'Industrial'] as CustomerType[]} disabled={locked} onChange={v => set('section1', { customerType: v as CustomerType | null })} />
        </Field>
        <Field label="Designation"><Input value={s1.designation} editable={!locked} placeholder="e.g. Facility manager" onChangeText={t => set('section1', { designation: t })} /></Field>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Field label="Units / flats"><NumberInput value={s1.numberOfUnits} editable={!locked} integer onChange={v => set('section1', { numberOfUnits: v })} /></Field></View>
          <View style={{ flex: 1 }}><Field label="Towers"><NumberInput value={s1.numberOfTowers} editable={!locked} integer onChange={v => set('section1', { numberOfTowers: v })} /></Field></View>
        </View>
        <Field label="Site type">
          <ChipChoice value={s0.siteType} options={SITE_TYPES} labels={{ commercial: 'Commercial', independent_house: 'Independent house', gated_community: 'Gated community', industrial: 'Industrial', maintenance: 'Maintenance' }}
            disabled={locked} allowClear={false} onChange={v => v && set('section0', { siteType: v as SiteType })} />
        </Field>
        <Field label="GPS">
          <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
            <Input value={s0.gpsLat != null && s0.gpsLng != null ? `${s0.gpsLat}, ${s0.gpsLng}` : ''} placeholder="Not recorded" editable={false} style={{ flex: 1 }} />
            {!locked && <Button title="Capture" variant="secondary" onPress={async () => {
              const pos = await getCurrentGps()
              if (pos) set('section0', { gpsLat: pos.lat, gpsLng: pos.lng, gpsAccuracy: (pos as { accuracy?: number | null }).accuracy ?? null })
              else Alert.alert('No GPS fix', 'Location is optional; you can finish without it.')
            }} />}
          </View>
        </Field>
      </Group>

      {/* 2 ------------------------------------------------------------ ELECTRICITY */}
      <Group n={1} title={GROUPS[1]} done={groupHasDetails[1]} open={open.has(1)} onToggle={toggleGroup}>
        <Field label="EB service numbers">
          {s2.ebServiceNumbers.map((n, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: space.xs, marginBottom: space.xs }}>
              <Input value={n} editable={!locked} placeholder={`EB service no. ${i + 1}`} style={{ flex: 1 }}
                onChangeText={t => { const next = [...s2.ebServiceNumbers]; next[i] = t; set('section2', { ebServiceNumbers: next }) }} />
              {!locked && s2.ebServiceNumbers.length > 1 && <Button title="✕" variant="danger" onPress={() => set('section2', { ebServiceNumbers: s2.ebServiceNumbers.filter((_, x) => x !== i) })} />}
            </View>
          ))}
          {!locked && <Button title="+ Add EB number" variant="secondary" onPress={() => set('section2', { ebServiceNumbers: [...s2.ebServiceNumbers, ''] })} />}
        </Field>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Field label="Sanctioned load (kW)"><NumberInput value={s2.sanctionedLoadKw} editable={!locked} onChange={v => set('section2', { sanctionedLoadKw: v })} /></Field></View>
          <View style={{ flex: 1 }}><Field label="Contract demand (kVA)"><NumberInput value={s2.contractDemandKva} editable={!locked} onChange={v => set('section2', { contractDemandKva: v })} /></Field></View>
        </View>
        <Field label="Phase type"><ChipChoice value={s2.phaseType} options={['1-phase', '3-phase'] as PhaseType[]} disabled={locked} onChange={v => set('section2', { phaseType: v as PhaseType | null })} /></Field>
        <Field label="Monthly bill (₹)"><NumberInput value={s2.monthlyBillRs} editable={!locked} onChange={v => set('section2', { monthlyBillRs: v })} /></Field>
        <Field label="Tariff category">
          <ChipChoice value={s2.tariffCategory} options={tariffOptions} disabled={locked} onChange={v => set('section2', { tariffCategory: v as TariffCategory | null })} />
        </Field>
        <Field label="Tariff rate on the bill (₹ per unit)" hint={s2.tariffCategory && categoryTariffHint(s2.tariffCategory) ? `Office rate for ${s2.tariffCategory}: ₹${categoryTariffHint(s2.tariffCategory)} (not used unless typed here)` : 'Used only for savings estimates.'}>
          <NumberInput value={s2.tariffRateRs ?? null} editable={!locked} onChange={v => set('section2', { tariffRateRs: v })} />
        </Field>
        <Field label="Net metering available">{yesNo(s2.netMetering, v => set('section2', { netMetering: v }))}</Field>
        <Field label="Units, last 24 months (kWh)"><NumberInput value={s2.history24MonthsUnits} editable={!locked} placeholder="Sum of 24 bills (for the estimate)" onChange={v => set('section2', { history24MonthsUnits: v })} /></Field>
        <Field label="Amount paid, last 24 months (₹)"><NumberInput value={s2.history24MonthsAmount} editable={!locked} onChange={v => set('section2', { history24MonthsAmount: v })} /></Field>
        {photoBlock('eb_bill', 'EB bill photo')}
      </Group>

      {/* 3 ------------------------------------------------------------ ROOF */}
      <Group n={2} title={GROUPS[2]} done={groupHasDetails[2]} open={open.has(2)} onToggle={toggleGroup}>
        <Field label="Installation type"><ChipChoice value={s3.installationType} options={['RCC', 'Sheet', 'Ground', 'Car Park'] as InstallationType[]} disabled={locked} onChange={v => set('section3', { installationType: v as InstallationType | null })} /></Field>
        <Field label="Available area (sq ft)"><NumberInput value={s3.availableAreaSqft} editable={!locked} onChange={v => set('section3', { availableAreaSqft: v })} /></Field>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><Field label="Length (ft)"><NumberInput value={s3.roofLengthFt} editable={!locked} onChange={v => set('section3', { roofLengthFt: v })} /></Field></View>
          <View style={{ flex: 1 }}><Field label="Width (ft)"><NumberInput value={s3.roofWidthFt} editable={!locked} onChange={v => set('section3', { roofWidthFt: v })} /></Field></View>
        </View>
        <Field label="Roof condition"><ChipChoice value={s3.roofCondition} options={['Good', 'Moderate', 'Needs Repair'] as RoofCondition[]} disabled={locked} onChange={v => set('section3', { roofCondition: v as RoofCondition | null })} /></Field>
        <Field label="Orientation"><ChipChoice value={s3.orientation} options={ROOF_ORIENTATIONS} disabled={locked} onChange={v => set('section3', { orientation: v as RoofOrientation | null })} /></Field>
        <Field label="Tilt"><ChipChoice value={s3.tiltType} options={['Flat', 'Sloped'] as TiltType[]} disabled={locked} onChange={v => set('section3', { tiltType: v as TiltType | null })} /></Field>
        <Field label="Tilt angle (°)"><NumberInput value={s3.tiltAngleDeg} editable={!locked} max={90} onChange={v => set('section3', { tiltAngleDeg: v })} /></Field>
        <Field label="Obstructions on roof">{yesNo(s3.hasObstructions, v => set('section3', { hasObstructions: v }))}</Field>
        {s3.hasObstructions === true && (
          <View style={{ gap: space.xs, marginBottom: space.sm }}>
            <Input value={s3.obstructionsDescription ?? ''} editable={!locked} placeholder="What are they? (water tank, lift room…)" onChangeText={t => set('section3', { obstructionsDescription: t })} />
            {s3.obstructionAreas.map((o: ObstructionAreaItem, i: number) => (
              <View key={i} style={{ flexDirection: 'row', gap: space.xs, alignItems: 'center' }}>
                <Input value={o.description} editable={!locked} placeholder="Item" style={{ flex: 2 }}
                  onChangeText={t => { const next = [...s3.obstructionAreas]; next[i] = { ...o, description: t }; set('section3', { obstructionAreas: next }) }} />
                <View style={{ flex: 1 }}><NumberInput value={o.areaSqft || null} editable={!locked} placeholder="sq ft"
                  onChange={v => { const next = [...s3.obstructionAreas]; next[i] = { ...o, areaSqft: v ?? 0 }; set('section3', { obstructionAreas: next }) }} /></View>
                {!locked && <Button title="✕" variant="danger" onPress={() => set('section3', { obstructionAreas: s3.obstructionAreas.filter((_, x) => x !== i) })} />}
              </View>
            ))}
            {!locked && <Button title="+ Add obstruction area" variant="secondary" onPress={() => set('section3', { obstructionAreas: [...s3.obstructionAreas, { description: '', areaSqft: 0 }] })} />}
          </View>
        )}
        {s3.hasObstructions !== true && s3.obstructionAreas.length > 0 && (
          <Text style={styles.hint}>{s3.obstructionAreas.length} obstruction row(s) kept but not deducted while “Obstructions on roof” is not Yes.</Text>
        )}
        <Field label="Waterproofing"><ChipChoice value={s3.waterproofingStatus || null} options={['Good', 'Needs repair', 'Not done']} disabled={locked} onChange={v => set('section3', { waterproofingStatus: v ?? '' })} /></Field>
        <Field label="Material access"><ChipChoice value={s3.materialAccess} options={['Stairs', 'Lift', 'Crane'] as MaterialAccess[]} disabled={locked} onChange={v => set('section3', { materialAccess: v as MaterialAccess | null })} /></Field>
        {calc.netFreeAreaSqft != null && <Text style={styles.hint}>Net usable area: {calc.netFreeAreaSqft.toLocaleString('en-IN')} sq ft → roof estimate {fmt(calc.capacityByRoofKw ?? 0)} kW</Text>}
        {photoBlock('roof', 'Roof photos')}
      </Group>

      {/* 4 ------------------------------------------------------------ SHADOW */}
      <Group n={3} title={GROUPS[3]} done={groupHasDetails[3]} open={open.has(3)} onToggle={toggleGroup}>
        <Field label="Shadow observed during the visit?">
          {yesNo(s4.shadowObserved, v => set('section4', v === false ? { shadowObserved: false, shadowAreaPercent: null, shadowSources: '', timeOfObservation: '' } : { shadowObserved: v }))}
        </Field>
        {s4.shadowObserved === true && (
          <>
            <Field label="Shadow sources"><Input value={s4.shadowSources} editable={!locked} placeholder="e.g. Adjacent tower, trees" onChangeText={t => set('section4', { shadowSources: t })} /></Field>
            <Field label="Time of observation"><Input value={s4.timeOfObservation} editable={!locked} placeholder="e.g. 11:30 AM" onChangeText={t => set('section4', { timeOfObservation: t })} /></Field>
            <Field label="Shadow area (%)"><NumberInput value={s4.shadowAreaPercent} editable={!locked} max={100} onChange={v => set('section4', { shadowAreaPercent: v })} /></Field>
          </>
        )}
        <Field label="Measured shadow-free sunlight (hours)" hint="Only if you measured it. Leave blank otherwise — this is not the generation assumption.">
          <View style={{ gap: space.xs }}>
            {([['sunHours8to10', '8–10 AM (0–2 h)', s4.sunHours8to10, 2], ['sunHours10to2', '10 AM–2 PM (0–4 h)', s4.sunHours10to2, 4], ['sunHours2to5', '2–5 PM (0–3 h)', s4.sunHours2to5, 3]] as const).map(([key, label, val, max]) => (
              <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Text style={{ flex: 1, fontWeight: '600' }}>{label}</Text>
                <View style={{ width: 110 }}><NumberInput value={val ?? null} editable={!locked} max={max} placeholder="hours" onChange={v => set('section4', { [key]: v, sunHoursTotal: null })} /></View>
              </View>
            ))}
            {s4.sunHoursTotal != null && <Text style={styles.hint}>Total entered by the office: {fmt(s4.sunHoursTotal)} h/day</Text>}
          </View>
        </Field>
        <Text style={styles.hint}>A shadow warning appears only from values entered here: shade above 30% or measured sunlight below 6 hours.</Text>
        {photoBlock('shadow', 'Shadow photos')}
      </Group>

      {/* 5 ------------------------------------------------------------ ELECTRICAL */}
      <Group n={4} title={GROUPS[4]} done={groupHasDetails[4]} open={open.has(4)} onToggle={toggleGroup}>
        <Field label="Main distribution board (MDB) location"><Input value={s5.mdbLocation} editable={!locked} onChangeText={t => set('section5', { mdbLocation: t })} /></Field>
        <Field label="Distance roof to inverter (m)"><NumberInput value={s5.roofToInverterDistanceM} editable={!locked} onChange={v => set('section5', { roofToInverterDistanceM: v })} /></Field>
        <Field label="Space for inverter"><Input value={s5.inverterSpace} editable={!locked} onChangeText={t => set('section5', { inverterSpace: t })} /></Field>
        <Field label="Earthing points available"><NumberInput value={s5.earthingPoints} editable={!locked} integer onChange={v => set('section5', { earthingPoints: v })} /></Field>
        <Field label="WiFi / internet">{yesNo(s5.wifiAvailable, v => set('section5', { wifiAvailable: v }))}</Field>
        <Field label="EB meter location"><Input value={s5.ebMeterLocation} editable={!locked} onChangeText={t => set('section5', { ebMeterLocation: t })} /></Field>
        <Field label="ACDB location"><Input value={s5.acdbLocation} editable={!locked} onChangeText={t => set('section5', { acdbLocation: t })} /></Field>
        <Field label="Earth pit location"><Input value={s5.earthPitLocation ?? ''} editable={!locked} onChangeText={t => set('section5', { earthPitLocation: t })} /></Field>
        <Field label="Cable routes (m)">
          {s5.cableRoutes.map((c: CableRouteItem, i: number) => (
            <View key={i} style={{ flexDirection: 'row', gap: space.xs, marginBottom: space.xs, alignItems: 'center' }}>
              <Input value={c.label} editable={!locked} placeholder="Route" style={{ flex: 2 }} onChangeText={t => { const next = [...s5.cableRoutes]; next[i] = { ...c, label: t }; set('section5', { cableRoutes: next }) }} />
              <View style={{ flex: 1 }}><NumberInput value={c.lengthM || null} editable={!locked} placeholder="m" onChange={v => { const next = [...s5.cableRoutes]; next[i] = { ...c, lengthM: v ?? 0 }; set('section5', { cableRoutes: next }) }} /></View>
              {!locked && <Button title="✕" variant="danger" onPress={() => set('section5', { cableRoutes: s5.cableRoutes.filter((_, x) => x !== i) })} />}
            </View>
          ))}
          {!locked && <Button title="+ Add cable route" variant="secondary" onPress={() => set('section5', { cableRoutes: [...s5.cableRoutes, { label: '', lengthM: 0 }] })} />}
          {calc.totalCableLengthM > 0 && <Text style={styles.hint}>Total with {Math.round((settings.cableBufferMultiplier - 1) * 100)}% buffer: {fmt(calc.totalCableLengthM)} m</Text>}
        </Field>
        {photoBlock('panel_mdb', 'Main panel / MDB photos')}
        {photoBlock('eb_meter', 'EB meter photos')}
      </Group>

      {/* 6 ------------------------------------------------------------ FEASIBILITY, PANELS, SAVINGS */}
      <Group n={5} title={GROUPS[5]} done={groupHasDetails[5]} open={open.has(5)} onToggle={toggleGroup}>
        <Text style={styles.sub}>Recommended capacity: {recommendedKw != null ? `${fmt(recommendedKw)} kW` : 'Pending'} <Text style={styles.optional}>(edit in Basic details)</Text></Text>

        <Text style={[styles.sub, { marginTop: space.sm }]}>Panels <Text style={styles.optional}>(optional)</Text></Text>
        <Field label="Panel rating (Wp)" hint={!panelChosen ? `Suggested: ${SUGGESTED_PANEL_WP} Wp. Nothing is saved until you pick one.` : undefined}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
            {PANEL_WP_OPTIONS.map(wp => (
              <Pressable key={wp} disabled={locked} onPress={() => { setCustomWp(false); set('section9', { panelWp: s9.panelWp === wp ? null : wp }) }}
                style={[styles.tagBtn, s9.panelWp === wp && styles.tagBtnActive, s9.panelWp == null && wp === SUGGESTED_PANEL_WP && styles.tagBtnSuggested]}>
                <Text style={[styles.tagText, s9.panelWp === wp && styles.tagTextActive]}>{wp} Wp{s9.panelWp == null && wp === SUGGESTED_PANEL_WP ? ' · suggested' : ''}</Text>
              </Pressable>
            ))}
            <Pressable disabled={locked} onPress={() => setCustomWp(true)} style={[styles.tagBtn, (customWp || (panelChosen && !PANEL_WP_OPTIONS.includes(s9.panelWp as 610))) && styles.tagBtnActive]}>
              <Text style={styles.tagText}>Custom</Text>
            </Pressable>
          </View>
          {(customWp || (panelChosen && !PANEL_WP_OPTIONS.includes(s9.panelWp as 610))) && (
            <View style={{ marginTop: space.xs }}><NumberInput value={s9.panelWp} editable={!locked} max={2000} placeholder="Wp, e.g. 655" onChange={v => set('section9', { panelWp: v && v > 0 ? v : null })} /></View>
          )}
        </Field>
        <Field label="Number of panels">
          <NumberInput value={enteredPanels} editable={!locked} integer placeholder={suggestedPanels != null ? `Suggested ${suggestedPanels}` : 'Optional'} onChange={v => setOverrides({ numberOfPanels: v && v > 0 ? v : null })} />
        </Field>
        {suggestedPanels != null && enteredPanels !== suggestedPanels && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm }}>
            <Text style={[styles.hint, { flex: 1 }]}>Suggested {suggestedPanels.toLocaleString('en-IN')} panels = {fmt(recommendedKw ?? 0)} kW × 1000 ÷ {fmt(s9.panelWp ?? 0)} Wp, rounded up</Text>
            {!locked && <Button title="Use" variant="secondary" onPress={() => setOverrides({ numberOfPanels: suggestedPanels })} />}
          </View>
        )}
        {calc.actualArrayKwp != null && (
          <Text style={[styles.hint, calc.arrayDifferenceKw ? { color: colors.warn, fontWeight: '700' } : null]}>
            Chosen panels add up to {fmt(calc.actualArrayKwp)} kWp
            {calc.arrayDifferenceKw ? ` (${calc.arrayDifferenceKw > 0 ? '+' : ''}${fmt(calc.arrayDifferenceKw)} kW vs the ${fmt(recommendedKw ?? 0)} kW recommendation; the recommendation is not changed)` : ''}
          </Text>
        )}
        <Field label="Panel technology"><Input value={s9.panelTechnology ?? ''} editable={!locked} placeholder="Optional, e.g. TOPCon bifacial" onChangeText={t => set('section9', { panelTechnology: t })} /></Field>

        <Text style={[styles.sub, { marginTop: space.sm }]}>Savings <Text style={styles.optional}>(optional)</Text></Text>
        <Field label="Monthly savings (₹)" hint={overrides?.monthlySavingsRs != null ? `= ${inr(overrides.monthlySavingsRs * 12)} a year` : undefined}>
          <NumberInput value={overrides?.monthlySavingsRs ?? null} editable={!locked} placeholder="Optional" onChange={v => setOverrides({ monthlySavingsRs: v })} />
        </Field>
        {calc.savingsSource === 'estimate' && calc.monthlySavingsRs != null && (
          <Text style={styles.hint}>
            Estimate: {fmt(recommendedKw ?? 0)} kW × {fmt(settings.generationPerKwPerDay)} units/kW/day × {fmt(settings.daysInMonth)} days = {(calc.unitsGeneratedPerMonth ?? 0).toLocaleString('en-IN')} units × ₹{fmt(calc.tariffRateUsed ?? 0)} = {inr(calc.monthlySavingsRs)}/month (assumption, not a quotation)
          </Text>
        )}
        <Field label="Show savings estimates in the report?">{yesNo(s9.includeFinancials, v => set('section9', { includeFinancials: v }))}</Field>

        <Text style={[styles.sub, { marginTop: space.sm }]}>Installation</Text>
        <Field label="Mounting structure"><Input value={s6.mountingStructure} editable={!locked} placeholder="e.g. Elevated GI" onChangeText={t => set('section6', { mountingStructure: t })} /></Field>
        <Field label="Cable route feasible?">{yesNo(s6.cableRouteFeasible, v => set('section6', { cableRouteFeasible: v }))}</Field>
        <Field label="Structural reinforcement needed?">{yesNo(s6.structuralReinforcement, v => set('section6', { structuralReinforcement: v }))}</Field>
        <Field label="Safety / access constraints"><Input value={s6.safetyConstraints} editable={!locked} multiline onChangeText={t => set('section6', { safetyConstraints: t })} /></Field>

        <Field label="Verdict (your decision, optional)">
          <ChipChoice value={s9.verdict} options={['FEASIBLE', 'CONDITIONAL', 'NOT_FEASIBLE'] as SurveyVerdict[]} labels={{ FEASIBLE: 'Feasible', CONDITIONAL: 'Conditional', NOT_FEASIBLE: 'Not feasible' }}
            disabled={locked} onChange={v => set('section9', { verdict: v as SurveyVerdict | null })} />
          <Text style={styles.hint}>{calc.suggestedVerdict ? `Suggestion from the entered values: ${calc.suggestedVerdict.replace('_', ' ').toLowerCase()} (not recorded unless you choose it)` : 'No suggestion yet (nothing to judge from).'}</Text>
        </Field>
        <Field label="Recommendation note"><Input value={s9.recommendationNote} editable={!locked} multiline onChangeText={t => set('section9', { recommendationNote: t })} /></Field>
        <Field label="Conditions / prerequisites"><Input value={s9.conditions} editable={!locked} multiline onChangeText={t => set('section9', { conditions: t })} /></Field>
        <Field label="Reason / note for the office"><Input value={overrides?.overrideReason ?? ''} editable={!locked} placeholder="Optional" onChangeText={t => setOverrides({ overrideReason: t })} /></Field>
      </Group>

      {/* 7 ------------------------------------------------------------ DOCUMENTS & PHOTOS */}
      <Group n={6} title={GROUPS[6]} done={groupHasDetails[6]} open={open.has(6)} onToggle={toggleGroup}>
        <Text style={styles.hint}>Tick what was collected. A tick does not need a photo; photos are optional for every site type.</Text>
        {([['ebBill', 'EB bill copy collected'], ['idProof', 'Customer ID proof collected'], ['roofPhotos', 'Roof photos taken'], ['panelPhoto', 'Electrical panel photo taken']] as const).map(([key, label]) => {
          const val = s7.checklist[key]
          return (
            <Pressable key={key} disabled={locked} onPress={() => set('section7', { checklist: { ...s7.checklist, [key]: !val } })}
              style={[styles.checkRow, val && { backgroundColor: colors.goodSoft, borderColor: colors.good }]}>
              <Text style={{ fontSize: 16, marginRight: space.sm }}>{val ? '✓' : '○'}</Text>
              <Text style={{ fontWeight: '700', color: val ? colors.good : colors.text }}>{label}</Text>
            </Pressable>
          )
        })}
        <Text style={styles.hint}>Suggested photos for this site type: {suggested.map(t => `${PHOTO_LABELS[t]}${hasPhoto(t) ? ' ✓' : ''}`).join(', ') || 'none'}.</Text>
        {photoBlock('id_proof', 'ID proof / GST certificate')}
        {photoBlock('general', 'Other photos')}
      </Group>

      {/* 8 ------------------------------------------------------------ REMARKS & SIGNATURES */}
      <Group n={7} title={GROUPS[7]} done={groupHasDetails[7]} open={open.has(7)} onToggle={toggleGroup}>
        <Field label="Special requirements"><Input value={s8.specialRequirements} editable={!locked} multiline onChangeText={t => set('section8', { specialRequirements: t })} /></Field>
        <Field label="Risks / constraints (internal)"><Input value={s8.risks} editable={!locked} multiline onChangeText={t => set('section8', { risks: t })} /></Field>
        <Text style={styles.hint}>Signatures are optional. You are recorded as the engineer from your login.</Text>
        {s8.engineerSigned && !draft.engineerSigUri && <Text style={styles.hint}>Engineer signature already saved on the server.</Text>}
        <SignaturePad title="Sales engineer signature (optional)" filePrefix="sig-eng" existingUri={draft.engineerSigUri} disabled={locked} onDrawing={setDrawing}
          onSaved={async (uri: string) => { await setSignature('engineer', uri) }} />
        <Field label="Customer representative name (optional)">
          <Input value={s8.customerRepName ?? ''} editable={!locked} placeholder="Person signing for the customer" onChangeText={t => set('section8', { customerRepName: t })} />
        </Field>
        {s8.customerSigned && !draft.customerSigUri && <Text style={styles.hint}>Customer signature already saved on the server.</Text>}
        <SignaturePad title="Customer signature (optional)" filePrefix="sig-cust" existingUri={draft.customerSigUri} disabled={locked} onDrawing={setDrawing}
          onSaved={async (uri: string) => { await setSignature('customer', uri) }} />
      </Group>
    </Screen>
  )
}

/* ------------------------------------------------------------------------------------------------------------------ */

function Group({ n, title, done, open, onToggle, children }: { n: number; title: string; done: boolean; open: boolean; onToggle: (n: number) => void; children: ReactNode }) {
  return (
    <Card style={{ paddingVertical: open ? undefined : space.sm }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => onToggle(n)}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <Text style={{ fontWeight: '800', fontSize: font.base, flex: 1 }}>{n + 1}. {title}</Text>
        <Text style={{ color: done ? colors.good : colors.muted, fontSize: font.small, fontWeight: '700', marginRight: space.sm }}>{done ? 'Has details' : 'Optional'}</Text>
        <Text style={{ color: colors.primary, fontWeight: '800' }}>{open ? '▾' : '▸'}</Text>
      </Pressable>
      {open && <View style={{ marginTop: space.sm }}>{children}</View>}
    </Card>
  )
}

/** Choice chips that start unselected; tapping the selected chip clears it (back to "not recorded"). */
function ChipChoice<T extends string>({ value, options, onChange, disabled, labels, allowClear = true }: {
  value: T | string | null | undefined; options: readonly T[]; onChange: (v: T | null) => void; disabled?: boolean; labels?: Record<string, string>; allowClear?: boolean
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }} accessibilityRole="radiogroup">
      {options.map(o => {
        const sel = value === o
        return (
          <Pressable key={o} disabled={disabled} accessibilityRole="radio" accessibilityState={{ selected: sel }}
            onPress={() => onChange(sel && allowClear ? null : o)} style={[styles.tagBtn, sel && styles.tagBtnActive]}>
            <Text style={[styles.tagText, sel && styles.tagTextActive]}>{sel ? '✓ ' : ''}{labels?.[o] ?? o}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

function PhotoSectionView({ sectionTag, photos, surveyServerId, locked, onCapture, onRemove, onRetry }: {
  sectionTag: string; photos: SurveyPhotoLocal[]; surveyServerId: string | null; locked: boolean; onCapture: (source: 'camera' | 'library') => void
  onRemove: (id: string) => void; onRetry: (p: SurveyPhotoLocal) => void
}) {
  const known = ['eb_bill', 'roof', 'shadow', 'panel_mdb', 'eb_meter', 'id_proof']
  const matching = photos.filter(p => p.section === sectionTag || (sectionTag === 'general' && !known.includes(p.section)))
  return (
    <View>
      {matching.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: space.sm }}>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            {matching.map(p => (
              <View key={p.id} style={styles.photoTile}>
                {p.localUri
                  ? <Image source={{ uri: p.localUri }} style={{ width: '100%', height: '100%' }} />
                  : surveyServerId && p.serverId
                    ? <ServerPhoto surveyId={surveyServerId} photoId={p.serverId} />
                    : <View style={styles.photoPlaceholder}><Text style={{ fontSize: 12, color: colors.muted, textAlign: 'center' }}>Saved on server</Text></View>}
                {p.pending === 1 && (
                  <View style={[styles.photoStatus, { backgroundColor: p.error ? colors.danger : 'rgba(15,23,42,0.7)' }]}>
                    <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }} numberOfLines={2}>{p.error ? 'Upload failed' : 'Waiting to upload'}</Text>
                  </View>
                )}
                {!locked && (
                  <Pressable accessibilityLabel="Remove photo" onPress={() => Alert.alert('Remove this photo?', p.pending === 1 ? 'It has not been uploaded; it will be deleted from the phone.' : 'It will also be removed from the server on the next sync.', [
                    { text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => onRemove(p.id) },
                  ])} style={styles.photoRemove}>
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>✕</Text>
                  </Pressable>
                )}
                {!locked && p.error && (
                  <Pressable accessibilityLabel="Retry upload" onPress={() => onRetry(p)} style={styles.photoRetry}>
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>Retry</Text>
                  </Pressable>
                )}
              </View>
            ))}
          </View>
        </ScrollView>
      ) : (
        <Text style={{ color: colors.muted, fontSize: font.small, marginBottom: space.sm }}>No photos here.</Text>
      )}
      {!locked && (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="📷 Take photo" variant="secondary" onPress={() => onCapture('camera')} style={{ flex: 1 }} />
          <Button title="🖼 Gallery" variant="secondary" onPress={() => onCapture('library')} style={{ flex: 1 }} />
        </View>
      )}
    </View>
  )
}

/** A photo uploaded from another device (e.g. before a reassignment): loaded from the server with the sign-in token. */
function ServerPhoto({ surveyId, photoId }: { surveyId: string; photoId: string }) {
  const [token, setToken] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    void accessToken().then(t => { if (live) setToken(t) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [])
  if (failed || !token) {
    return <View style={styles.photoPlaceholder}><Text style={{ fontSize: 12, color: colors.muted, textAlign: 'center' }}>{failed ? 'Saved on server' : 'Loading…'}</Text></View>
  }
  return (
    <Image source={{ uri: `${config.apiUrl}/surveys/${surveyId}/photos/${photoId}/file`, headers: { Authorization: `Bearer ${token}` } }}
      style={{ width: '100%', height: '100%' }} onError={() => setFailed(true)} />
  )
}

const styles = StyleSheet.create({
  cardTitle: { fontWeight: '800', fontSize: font.large, marginBottom: space.sm, color: colors.primaryDark },
  sub: { fontWeight: '800', fontSize: font.base, color: colors.text, marginBottom: space.xs },
  optional: { fontWeight: '400', color: colors.muted, fontSize: font.small },
  hint: { fontSize: font.small, color: colors.muted, marginBottom: space.sm },
  estimateBox: { backgroundColor: colors.surface, borderRadius: 8, padding: space.sm, marginBottom: space.sm, borderWidth: 1, borderColor: colors.border },
  tagBtn: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.bg },
  tagBtnActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  tagBtnSuggested: { borderStyle: 'dashed', borderColor: colors.primary },
  tagText: { fontSize: font.small, fontWeight: '700', color: colors.muted },
  tagTextActive: { color: colors.primary, fontWeight: '800' },
  warnBanner: { backgroundColor: colors.warnSoft, borderWidth: 1.5, borderColor: colors.warn, borderRadius: 8, padding: space.sm, marginBottom: space.md, gap: 4 },
  warnTitle: { fontWeight: '800', color: colors.warn },
  warnText: { fontSize: font.small, color: colors.text },
  checkRow: { flexDirection: 'row', alignItems: 'center', padding: space.sm, marginBottom: space.xs, backgroundColor: colors.surface, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  photoTile: { width: 110, height: 110, borderRadius: 8, overflow: 'hidden', position: 'relative', borderWidth: 1, borderColor: colors.border },
  photoPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, padding: 6 },
  photoStatus: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 4, paddingVertical: 2 },
  photoRemove: { position: 'absolute', top: 4, right: 4, backgroundColor: 'rgba(239, 68, 68, 0.85)', borderRadius: 12, width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  photoRetry: { position: 'absolute', top: 4, left: 4, backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2 },
})
