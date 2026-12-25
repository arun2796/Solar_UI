import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldAlert } from 'lucide-react'
import { api, errorMessage, problemOf, statusOf } from '../../lib/api'
import type { SurveyDetail, SurveyVerdict } from '../../lib/types'
import { invalidateSurveyData } from '../../lib/invalidate'
import { explainEstimate, fmt, mathSettingsFromApi, MIN_SHADOW_FREE_SUN_HOURS, PANEL_WP_OPTIONS, resolveSurvey, SHADE_WARNING_PERCENT, suggestedPanelCount, SUGGESTED_PANEL_WP } from '../../lib/surveyMath'
import { resolveConflicts, type MergeConflict } from '../../lib/surveyMerge'
import { Button, Field, Input, Modal, Notice, Select, Textarea } from '../../components/ui'
import {
  buildSurveyPayload, displayValue, formFromSurvey, mergeForSave, rupees, validateSurveyForm,
  type FormKey, type SurveyForm, type SurveyLike, type SurveyPayload,
} from './surveyForm'

interface SurveyEditModalProps {
  open: boolean
  onClose: () => void
  survey: SurveyDetail
  onUpdated?: () => void
}

type TabKey = 'customer' | 'utility' | 'roof' | 'shading' | 'electrical' | 'verdict'
type TextKey = Exclude<FormKey, 'section9.includeFinancials'>
type SaveRequest = SurveyPayload & { version: number }
type PendingConflict = { merged: SurveyPayload; conflicts: MergeConflict[]; latest: SurveyDetail }

const NOT_RECORDED = '— Not recorded —'
const VERDICT_LABEL: Record<SurveyVerdict, string> = { FEASIBLE: 'Feasible', CONDITIONAL: 'Conditional', NOT_FEASIBLE: 'Not feasible' }
const isPresetWp = (v: string) => (PANEL_WP_OPTIONS as readonly number[]).includes(Number(v))
const numOrNull = (v: string) => { const t = v.trim(); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
/** −0.08 kW / +1.2 kW */
const signedKw = (v: number) => `${v < 0 ? '−' : '+'}${fmt(Math.abs(v))} kW`

/** The top-level values the form falls back to when the data sections lack them. */
const topLevel = (s: SurveyDetail): Omit<SurveyLike, 'data' | 'overrides'> => ({
  customerName: s.customerName, siteAddress: s.siteAddress, siteType: s.siteType, verdict: s.verdict ?? null,
  customerRepName: s.customerRepName ?? null, calculations: s.calculations ?? null,
})

export function SurveyEditModal({ open, onClose, survey, onUpdated }: SurveyEditModalProps) {
  const qc = useQueryClient()
  const [activeTab, setActiveTab] = useState<TabKey>('customer')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // server = the server copy this edit is based on (its version is sent with Save; it is the base of a 409 merge).
  // origin = the copy the form was filled from (stored values kept for every field the form does not hold).
  const [server, setServer] = useState<SurveyPayload & { version: number }>(() => ({ version: survey.version, data: survey.data ?? {}, overrides: survey.overrides ?? null }))
  const [origin, setOrigin] = useState<SurveyLike>(survey)
  const [form, setForm] = useState<SurveyForm>(() => formFromSurvey(survey))
  const [wpCustom, setWpCustom] = useState(() => form['section9.panelWp'] !== '' && !isPresetWp(form['section9.panelWp']))
  const [showEstimate, setShowEstimate] = useState(false)
  const [merging, setMerging] = useState(false)
  const [mergeNotice, setMergeNotice] = useState<string[] | null>(null)
  const [conflict, setConflict] = useState<PendingConflict | null>(null)
  const [choices, setChoices] = useState<Record<string, 'mine' | 'theirs'>>({})

  // Settings only feed the estimate and its explanation; they never change a value in the form.
  const settingsQuery = useQuery({ queryKey: ['survey-settings'], queryFn: api.surveys.settings.get, enabled: open })
  const settings = mathSettingsFromApi(settingsQuery.data)

  const set = (k: TextKey, v: string) => setForm(f => ({ ...f, [k]: v }))
  const bind = (k: TextKey) => ({ value: form[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k, e.target.value) })

  // Live numbers from exactly what Save would send (the same rules as the server).
  const payload = buildSurveyPayload(origin, form)
  const live = resolveSurvey(payload.data, payload.overrides, settings)
  const savingsEstimate = resolveSurvey(payload.data, { ...(payload.overrides ?? {}), overrideMonthlySavingsRs: null }, settings)
  const kw = numOrNull(form['overrides.overrideSystemSizeKw'])
  const wp = numOrNull(form['section9.panelWp'])
  const suggestedPanels = suggestedPanelCount(kw, wp)
  const monthly = numOrNull(form['overrides.overrideMonthlySavingsRs'])
  const shadeOff = form['section4.shadowObserved'].trim().toUpperCase() === 'NO'
  const panelChosen = form['section9.panelWp'] !== '' || wpCustom

  /** Fills the form from a merged copy (after a 409) without losing anything the person typed. */
  const adopt = (merged: SurveyPayload, latest: SurveyDetail) => {
    const o: SurveyLike = { ...topLevel(latest), data: merged.data, overrides: merged.overrides }
    const f = formFromSurvey(o)
    setOrigin(o)
    setForm(f)
    setWpCustom(f['section9.panelWp'] !== '' && !isPresetWp(f['section9.panelWp']))
    return { o, f }
  }

  const save = useMutation({
    mutationFn: (p: SaveRequest) => api.surveys.update(survey.id, p),
    onSuccess: updated => {
      qc.setQueryData(['survey', survey.id], updated)
      invalidateSurveyData(qc, survey.id)
      onUpdated?.()
      onClose()
    },
    onError: (err, sent) => {
      const p = problemOf(err)
      if (statusOf(err) === 409 && /modified elsewhere/i.test(p.detail ?? '')) void mergeWithLatest(sent, p.current as SurveyDetail | undefined)
      else setErrorMsg(errorMessage(err))
    },
  })

  /** "Survey was modified elsewhere": keep what was typed, load the newest copy and merge (never a blind retry). */
  async function mergeWithLatest(sent: SaveRequest, current: SurveyDetail | undefined) {
    setMerging(true)
    setErrorMsg(null)
    let latest = current
    try {
      latest = await api.surveys.get(survey.id)
    } catch (e) {
      if (!latest) {
        setErrorMsg(`This survey was changed elsewhere and the newest copy could not be loaded (${errorMessage(e)}). Your changes are still here; try Save again.`)
        setMerging(false)
        return
      }
    }
    const theirs: SurveyPayload = { data: latest.data ?? {}, overrides: latest.overrides ?? null }
    const r = mergeForSave({ data: server.data, overrides: server.overrides }, { data: sent.data, overrides: sent.overrides }, theirs)
    setServer({ version: latest.version, ...theirs })
    qc.setQueryData(['survey', survey.id], latest)
    if (r.conflicts.length === 0) {
      adopt(r.merged, latest)
      setMergeNotice(r.takenFromTheirs)
    } else {
      setMergeNotice(null)
      setChoices(Object.fromEntries(r.conflicts.map(c => [c.path, 'mine' as const])))
      setConflict({ merged: r.merged, conflicts: r.conflicts, latest })
    }
    setMerging(false)
  }

  const submit = (o: SurveyLike, f: SurveyForm) => {
    const errors = validateSurveyForm(f)
    if (errors.length) { setErrorMsg(errors.join(' ')); return }
    setErrorMsg(null)
    save.mutate({ version: server.version, ...buildSurveyPayload(o, f) })
  }

  const saveWithChoices = () => {
    if (!conflict) return
    const resolved = resolveConflicts(conflict.merged, conflict.conflicts, choices)
    const { o, f } = adopt(resolved, conflict.latest)
    setConflict(null)
    setMergeNotice(null)
    submit(o, f)            // saved with the newest version; another 409 starts this again
  }

  const tabs: { key: TabKey; label: string }[] = [
    { key: 'customer', label: '1. Customer & Site' },
    { key: 'utility', label: '2. Electricity & Bill' },
    { key: 'roof', label: '3. Roof & Civil' },
    { key: 'shading', label: '4. Shading & Sun' },
    { key: 'electrical', label: '5. Electrical & Route' },
    { key: 'verdict', label: '6. Sizing & Verdict' },
  ]

  /** A select with an explicit blank answer; a stored value outside the list is still shown (and kept). */
  const choice = (k: TextKey, options: [string, string][], onPick?: (v: string) => void) => {
    const v = form[k]
    const known = v === '' || options.some(([o]) => o === v)
    return (
      <Select value={v} onChange={e => (onPick ? onPick(e.target.value) : set(k, e.target.value))}>
        <option value="">{NOT_RECORDED}</option>
        {!known && <option value={v}>{v}</option>}
        {options.map(([o, label]) => <option key={o} value={o}>{label}</option>)}
      </Select>
    )
  }

  const busy = save.isPending || merging

  return (
    <Modal
      open={open}
      title={`Edit Survey Details · ${survey.surveyRef || 'Draft'}`}
      onClose={onClose}
      wide
      closeOnBackdrop={false}
    >
      <div className="space-y-4">
        {errorMsg && <Notice tone="error">{errorMsg}</Notice>}
        {merging && <Notice tone="info">This survey was changed elsewhere. Loading the newest copy and combining it with your changes…</Notice>}
        {mergeNotice && (
          <Notice tone="info">
            <span className="font-semibold">This survey was changed elsewhere while you were editing.</span>{' '}
            Everything you typed is kept.{' '}
            {mergeNotice.length > 0
              ? <>These fields were taken from the newer copy: <span className="font-semibold">{mergeNotice.join(', ')}</span>.</>
              : <>No field you can edit here was changed there.</>}{' '}
            Check the form, then press Save again.
          </Notice>
        )}

        {conflict && (
          <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4" role="group" aria-label="Resolve conflicting changes">
            <div>
              <h3 className="font-bold text-amber-900">Changed in two places</h3>
              <p className="text-sm text-amber-800">
                Someone saved this survey while you were editing, and these fields were changed both here and there. Choose which value to keep for each, then save.
                Everything else from both copies is combined automatically.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-amber-200 text-left text-xs font-semibold text-amber-900">
                    <th className="py-2 pr-3">Field</th><th className="py-2 pr-3">Your value</th><th className="py-2 pr-3">Their value</th><th className="py-2">Keep</th>
                  </tr>
                </thead>
                <tbody>
                  {conflict.conflicts.map(c => (
                    <tr key={c.path} className="border-b border-amber-100 last:border-0">
                      <th scope="row" className="py-2 pr-3 text-left font-semibold text-slate-900">{c.label}</th>
                      <td className="py-2 pr-3 text-slate-800">{displayValue(c.mine)}</td>
                      <td className="py-2 pr-3 text-slate-800">{displayValue(c.theirs)}</td>
                      <td className="py-2">
                        <div className="flex flex-wrap gap-3">
                          {(['mine', 'theirs'] as const).map(side => (
                            <label key={side} className="inline-flex cursor-pointer items-center gap-1.5">
                              <input
                                type="radio"
                                name={`conflict-${c.path}`}
                                checked={choices[c.path] === side}
                                onChange={() => setChoices(ch => ({ ...ch, [c.path]: side }))}
                                className="accent-sky-700"
                              />
                              {side === 'mine' ? 'Keep mine' : 'Use theirs'}
                            </label>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end">
              <Button loading={save.isPending} onClick={saveWithChoices}>Save with these choices</Button>
            </div>
          </div>
        )}

        {/* Tab navigation */}
        <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-2">
          {tabs.map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === t.key
                  ? 'bg-sky-700 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Customer & Site */}
        {activeTab === 'customer' && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Customer / Company Name *">
                <Input {...bind('section0.customerName')} placeholder="e.g. Apollo Speciality Hospitals" />
              </Field>
              <Field label="Site Type *">
                <Select value={form['section0.siteType']} onChange={e => set('section0.siteType', e.target.value)}>
                  <option value="independent_house">Independent House</option>
                  <option value="gated_community">Gated Community / Residential</option>
                  <option value="commercial">Commercial</option>
                  <option value="industrial">Industrial</option>
                  <option value="maintenance">Maintenance</option>
                </Select>
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <Field label="Site Full Address *">
                <Textarea rows={2} {...bind('section0.siteAddress')} placeholder="Complete postal address with landmarks" />
              </Field>
              <Field label="Visit date">
                <Input type="date" {...bind('section0.dateOfVisit')} />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Contact Person Name">
                <Input {...bind('section1.contactPerson')} placeholder="e.g. Dr. S. Ramanathan" />
              </Field>
              <Field label="Designation / Role">
                <Input {...bind('section1.designation')} placeholder="e.g. Facility Director" />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mobile Phone (10 Digits)">
                <Input {...bind('section1.phone')} placeholder="e.g. 9840123456" />
              </Field>
              <Field label="Email Address">
                <Input type="email" {...bind('section1.email')} placeholder="e.g. info@client.com" />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Customer Classification">
                <Input {...bind('section1.customerType')} placeholder="e.g. Private Limited / Trust" />
              </Field>
              <Field label="Customer Representative (Signee)">
                <Input {...bind('section8.customerRepName')} placeholder="Name of customer signee" />
              </Field>
            </div>
          </div>
        )}

        {/* Tab 2: Electricity & Bill */}
        {activeTab === 'utility' && (
          <div className="space-y-3">
            <Field label="EB Consumer / Service Numbers (comma-separated)">
              <Input {...bind('section2.ebServiceNumbers')} placeholder="e.g. 01-234-567-890, 01-234-567-891" />
            </Field>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Sanctioned Load (kW)">
                <Input type="number" step="0.1" min="0" {...bind('section2.sanctionedLoadKw')} placeholder="e.g. 50" />
              </Field>
              <Field label="Contract Demand (kVA)">
                <Input type="number" step="0.1" min="0" {...bind('section2.contractDemandKva')} placeholder="e.g. 60" />
              </Field>
              <Field label="Phase Connection">
                {choice('section2.phaseType', [['Three', 'Three Phase'], ['Single', 'Single Phase']])}
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Monthly Bill Amount (₹)">
                <Input type="number" step="1" min="0" {...bind('section2.monthlyBillRs')} placeholder="e.g. 45000" />
              </Field>
              <Field label="Tariff Rate (₹ / Unit)" hint="From the bill. Used only for the savings estimate.">
                <Input type="number" step="0.01" min="0" {...bind('section2.tariffRateRsPerUnit')} placeholder="e.g. 9.50" />
              </Field>
              <Field label="Tariff Category">
                {choice('section2.tariffCategory', [['LA1A', 'LA1A – Domestic'], ['LA1D', 'LA1D – Domestic common service'], ['LM51', 'LM51 – Commercial'], ['HT1', 'HT1 – Industrial']])}
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Net Metering Available">
                {choice('section2.netMeteringAvailable', [['YES', 'YES'], ['NO', 'NO']])}
              </Field>
              <Field label="24-Month Total Units (kWh)">
                <Input type="number" step="1" min="0" {...bind('section2.units24Months')} placeholder="e.g. 120000" />
              </Field>
              <Field label="24-Month Total Bill (₹)">
                <Input type="number" step="1" min="0" {...bind('section2.amountPaid24Months')} placeholder="e.g. 1140000" />
              </Field>
            </div>
          </div>
        )}

        {/* Tab 3: Roof & Civil */}
        {activeTab === 'roof' && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Installation / Roof Type">
                {choice('section3.installationType', [['RCC', 'RCC Concrete Roof'], ['Sheet', 'Metal / Industrial Sheet'], ['Ground', 'Ground Mounted'], ['Car Park', 'Solar Car Park / Canopy']])}
              </Field>
              <Field label="Roof Condition">
                {choice('section3.roofCondition', [['Good', 'Good / Sound'], ['Moderate', 'Moderate'], ['Needs Repair', 'Needs Repair / Crack Repairs']])}
              </Field>
              <Field label="Waterproofing Status">
                {choice('section3.waterproofingStatus', [['Good', 'Good Condition'], ['Damaged', 'Damaged / Flaking'], ['None', 'None']])}
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Length (Feet)">
                <Input type="number" step="0.1" min="0" {...bind('section3.lengthFt')} placeholder="e.g. 60" />
              </Field>
              <Field label="Width (Feet)">
                <Input type="number" step="0.1" min="0" {...bind('section3.widthFt')} placeholder="e.g. 40" />
              </Field>
              <Field label="Net Available Area (Sq. Ft)">
                <Input type="number" step="1" min="0" {...bind('section3.availableAreaSqft')} placeholder="e.g. 2400" />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Roof Orientation">
                {choice('section3.orientation', [['South', 'True South'], ['South-East', 'South-East'], ['South-West', 'South-West'], ['East', 'East'], ['West', 'West'], ['North', 'North'], ['South-North', 'South-North']])}
              </Field>
              <Field label="Roof Tilt Type">
                {choice('section3.tilt', [['Flat', 'Flat Roof (0° - 5°)'], ['Sloped', 'Sloped Roof']])}
              </Field>
              <Field label="Tilt Angle (Degrees)">
                <Input type="number" step="1" min="0" max="90" {...bind('section3.tiltAngleDeg')} placeholder="e.g. 11" />
              </Field>
            </div>

            <Field label="Material Access to Roof">
              {choice('section3.materialAccess', [['Stairs', 'Internal / External Stairs'], ['Lift', 'Goods Lift'], ['Crane', 'Crane Lifting Required'], ['Scaffolding', 'Scaffolding / Winch']])}
            </Field>
          </div>
        )}

        {/* Tab 4: Shading & measured sunlight */}
        {activeTab === 'shading' && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Shadow Observed on Roof">
                {choice('section4.shadowObserved', [['NO', 'NO — Free of Obstacles'], ['YES', 'YES — Obstacles Present']], v => {
                  // NO: the shade % and sources no longer apply and are not sent
                  setForm(f => (v.toUpperCase() === 'NO'
                    ? { ...f, 'section4.shadowObserved': v, 'section4.shadowAreaPercent': '', 'section4.shadowSources': '' }
                    : { ...f, 'section4.shadowObserved': v }))
                })}
              </Field>
              <Field label="Shadow Area (% of Total Roof)" hint={shadeOff ? 'Not applicable: no shadow observed' : undefined}>
                <Input type="number" step="1" min="0" max="100" {...bind('section4.shadowAreaPercent')} disabled={shadeOff} placeholder={shadeOff ? '' : 'e.g. 5'} />
              </Field>
            </div>

            <Field label="Measured shadow-free sunlight (hours/day) — leave blank if not measured">
              <Input type="number" step="0.1" min="0" max="24" {...bind('section4.totalShadowFreeSunHours')} placeholder="Not measured" />
            </Field>

            <Field label="Shadow Sources & Obstructions Description">
              <Textarea
                rows={3}
                {...bind('section4.shadowSources')}
                disabled={shadeOff}
                placeholder={shadeOff ? 'Not applicable: no shadow observed' : 'e.g. Water tank on North corner (10 ft high), parapet wall 3 ft, tree branch on South-West'}
              />
            </Field>

            <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 ring-1 ring-inset ring-slate-200">
              <span className="font-semibold text-slate-700">Generation assumption (not a measurement):</span>{' '}
              {fmt(settings.generationPerKwPerDay)} units per kW per day, from Settings → Calculations. It is used only to estimate capacity and savings.
              The measured sunlight above is what the shadow check uses.
            </p>

            <WarningBox title="Shadow warning" warnings={live.shadowWarnings}
              none={`No shadow warning. A warning shows only when shade covers more than ${SHADE_WARNING_PERCENT}% of the area (with shadow observed) or measured sunlight is below ${MIN_SHADOW_FREE_SUN_HOURS} hours a day; blank values never raise one.`} />
          </div>
        )}

        {/* Tab 5: Electrical Route & Notes */}
        {activeTab === 'electrical' && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Main Distribution Board (MDB) Location">
                <Input {...bind('section5.mdbLocation')} placeholder="e.g. Ground Floor Electrical Room" />
              </Field>
              <Field label="Roof to Inverter Cable Distance (Meters)">
                <Input type="number" step="1" min="0" {...bind('section5.roofToInverterDistanceM')} placeholder="e.g. 25" />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Inverter Space Available">
                {choice('section5.inverterSpaceAvailable', [['Indoor', 'Indoor (Well Ventilated)'], ['Outdoor', 'Outdoor / Shaded Roof'], ['Wall Mounted', 'Wall Mounted in Passage'], ['Not Available', 'Not Available']])}
              </Field>
              <Field label="Earthing Points Available">
                {choice('section5.earthingPointsAvailable', [['Adequate', 'Adequate Points Exist'], ['New Required', 'New Earth Pits Required'], ['None', 'None']])}
              </Field>
              <Field label="WiFi / Monitoring Internet Available">
                {choice('section5.wifiAvailable', [['YES', 'YES'], ['NO', 'NO']])}
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="ACDB Location">
                <Input {...bind('section5.acdbLocation')} placeholder="e.g. Beside Inverter / Panel" />
              </Field>
              <Field label="Cable Route Feasible">
                {choice('section6.cableRouteFeasible', [['YES', 'YES'], ['NO', 'NO']])}
              </Field>
              <Field label="Structural Reinforcement Needed">
                {choice('section6.structuralReinforcementNeeded', [['NO', 'NO'], ['YES', 'YES']])}
              </Field>
            </div>

            <Field label="Mounting Structure Type">
              <Input {...bind('section6.mountingStructureType')} placeholder="e.g. Elevated Hot Dip GI Structure (8 ft clearance)" />
            </Field>

            <Field label="General Observations">
              <Textarea rows={2} {...bind('section8.generalObservations')} placeholder="Any key findings or site observations" />
            </Field>

            <Field label="Special Requirements">
              <Input {...bind('section8.specialRequirements')} placeholder="e.g. DG synchronization required, zero-export device needed" />
            </Field>

            <Field label="Risks & Special Constraints">
              <Input {...bind('section8.risks')} placeholder="e.g. High wind zone; crane permission needed from society" />
            </Field>
          </div>
        )}

        {/* Tab 6: Sizing (one recommendation, panels, savings) & Verdict */}
        {activeTab === 'verdict' && (
          <div className="space-y-4">
            <section className="space-y-3 rounded-lg border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-900">Recommendation and panels</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Recommended capacity (kW)" hint={kw == null ? 'Blank = Pending (no recommendation yet)' : undefined}>
                  <Input type="number" step="0.01" min="0" {...bind('overrides.overrideSystemSizeKw')} placeholder="Pending" />
                </Field>
                <div className="flex items-end pb-1">
                  <Button variant="ghost" onClick={() => setShowEstimate(v => !v)} aria-expanded={showEstimate}>
                    {showEstimate ? 'Hide estimate' : 'Show estimate'}
                  </Button>
                </div>
              </div>

              {showEstimate && (
                <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700 ring-1 ring-inset ring-slate-200">
                  <div className="font-semibold text-slate-800">Estimate from the entered bills and roof (not saved unless you use it)</div>
                  <ul className="list-disc space-y-0.5 pl-5">
                    {explainEstimate(live, settings).map(line => <li key={line}>{line}</li>)}
                  </ul>
                  <p className="text-slate-500">Assumptions from Settings: {fmt(settings.generationPerKwPerDay)} units per kW per day (generation assumption), {fmt(settings.areaPerKwSqft)} sq ft per kW.</p>
                  {live.estimatedSystemSizeKw != null && (
                    <Button variant="secondary" onClick={() => set('overrides.overrideSystemSizeKw', String(live.estimatedSystemSizeKw))}>
                      Use estimate ({fmt(live.estimatedSystemSizeKw)} kW)
                    </Button>
                  )}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Panels (count)" hint="Optional">
                  <Input type="number" step="1" min="1" {...bind('overrides.overrideNumberOfPanels')} placeholder={suggestedPanels != null ? `Suggested ${suggestedPanels}` : 'Not entered'} />
                </Field>

                {/* not a <label>: it holds buttons */}
                <div className="block text-sm" role="group" aria-labelledby="panel-wp-label">
                  <span id="panel-wp-label" className="mb-1.5 block text-[13px] font-medium text-slate-700">Panel rating (Wp)</span>
                  {panelChosen ? (
                    <div className="flex gap-2">
                      <Select
                        aria-label="Panel rating (Wp)"
                        value={wpCustom ? 'custom' : form['section9.panelWp']}
                        onChange={e => {
                          if (e.target.value === 'custom') setWpCustom(true)
                          else { setWpCustom(false); set('section9.panelWp', e.target.value) }
                        }}
                      >
                        {PANEL_WP_OPTIONS.map(o => <option key={o} value={String(o)}>{o} Wp{o === SUGGESTED_PANEL_WP ? ' (suggested)' : ''}</option>)}
                        <option value="custom">Custom…</option>
                      </Select>
                      <Button variant="ghost" onClick={() => { setWpCustom(false); set('section9.panelWp', '') }} title="Remove the panel rating">Clear</Button>
                    </div>
                  ) : (
                    <Button variant="secondary" onClick={() => { setWpCustom(false); set('section9.panelWp', String(SUGGESTED_PANEL_WP)) }}>Choose panel</Button>
                  )}
                  <span className="mt-1.5 block text-xs leading-relaxed text-slate-500">
                    {!panelChosen ? 'Not chosen' : wp === SUGGESTED_PANEL_WP && !wpCustom ? 'Suggested rating; change it if another panel is planned' : 'Optional'}
                  </span>
                </div>

                <Field label="Panel technology" hint="Optional">
                  <Input {...bind('section9.panelTechnology')} placeholder="e.g. TOPCon bifacial" />
                </Field>
              </div>

              {wpCustom && (
                <Field label="Custom panel rating (Wp)" hint="Any positive rating up to 2000 Wp">
                  <Input type="number" step="1" min="1" max="2000" {...bind('section9.panelWp')} placeholder="e.g. 585" className="sm:max-w-xs" />
                </Field>
              )}

              <div className="space-y-1 text-sm text-slate-700">
                {suggestedPanels != null ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span>Suggested: <span className="font-semibold">{suggestedPanels.toLocaleString('en-IN')} panels</span> ({fmt(kw!)} kW ÷ {fmt(wp!)} Wp, rounded up)</span>
                    {form['overrides.overrideNumberOfPanels'] !== String(suggestedPanels) && (
                      <Button variant="ghost" onClick={() => set('overrides.overrideNumberOfPanels', String(suggestedPanels))}>Use suggestion</Button>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">A suggested panel count appears once the capacity and the panel rating are entered.</p>
                )}
                {live.actualArrayKwp != null && (
                  <p>
                    Actual array: <span className="font-semibold">{fmt(live.actualArrayKwp)} kWp</span>{' '}
                    ({(live.numberOfPanels ?? 0).toLocaleString('en-IN')} {live.panelCountSource === 'suggested' ? 'suggested ' : ''}panels × {fmt(live.panelWpUsed ?? 0)} Wp)
                    {live.arrayDifferenceKw != null && live.arrayDifferenceKw !== 0 && live.recommendedSystemSizeKw != null && (
                      <span className="text-slate-500"> · {signedKw(live.arrayDifferenceKw)} vs {fmt(live.recommendedSystemSizeKw)} kW recommendation (the recommendation is not changed)</span>
                    )}
                  </p>
                )}
              </div>

              <WarningBox title="Roof warning" warnings={live.roofWarnings} />
            </section>

            <section className="space-y-3 rounded-lg border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-900">Savings (optional)</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Monthly savings (₹)" hint={monthly != null && monthly >= 0 ? `Annual: ${rupees(monthly * 12)} (monthly × 12)` : 'Blank = not stated'}>
                  <Input type="number" step="1" min="0" {...bind('overrides.overrideMonthlySavingsRs')} placeholder="Not entered" />
                </Field>
                <div className="space-y-1 self-center text-xs text-slate-600">
                  {savingsEstimate.savingsSource === 'estimate' && savingsEstimate.monthlySavingsRs != null ? (
                    <>
                      <p>
                        Estimate: {fmt(savingsEstimate.recommendedSystemSizeKw ?? 0)} kW × {fmt(settings.generationPerKwPerDay)} units/kW/day × {fmt(settings.daysInMonth)} days × ₹{fmt(savingsEstimate.tariffRateUsed ?? 0)}/unit
                        {' '}= <span className="font-semibold">{rupees(savingsEstimate.monthlySavingsRs)}/month</span> ({rupees(savingsEstimate.annualSavingsRs ?? 0)}/year)
                      </p>
                      {monthly !== savingsEstimate.monthlySavingsRs && (
                        <Button variant="ghost" onClick={() => set('overrides.overrideMonthlySavingsRs', String(savingsEstimate.monthlySavingsRs))}>Use estimate</Button>
                      )}
                    </>
                  ) : (
                    <p>Estimate: kW × {fmt(settings.generationPerKwPerDay)} units/kW/day × {fmt(settings.daysInMonth)} days × tariff. It needs the recommended capacity and the tariff rate from the bill (Electricity tab).</p>
                  )}
                  <p className="text-slate-500">No tariffs, prices, payback or financing are assumed.</p>
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={form['section9.includeFinancials']}
                  onChange={e => setForm(f => ({ ...f, 'section9.includeFinancials': e.target.checked }))}
                  className="h-4 w-4 accent-sky-700"
                />
                Include savings estimates in the PDF
              </label>
            </section>

            <section className="space-y-3 rounded-lg border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-900">Verdict and notes</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Recorded verdict" hint="Optional. Only what a person chooses is recorded.">
                  {choice('section9.verdict', [['FEASIBLE', 'FEASIBLE — Recommended for Solar PV'], ['CONDITIONAL', 'CONDITIONAL — Feasible with Pre-requisites'], ['NOT_FEASIBLE', 'NOT FEASIBLE — Site Unsuitable']])}
                </Field>
                <div className="self-center text-sm text-slate-600">
                  Suggested from the entered values:{' '}
                  <span className="font-semibold text-slate-900">{live.suggestedVerdict ? VERDICT_LABEL[live.suggestedVerdict] : 'none yet'}</span>
                  <span className="block text-xs text-slate-500">A suggestion only; it is not saved as the verdict.</span>
                </div>
              </div>

              <Field label="Engineer Recommendation Notes">
                <Textarea rows={2} {...bind('section9.recommendationNote')} placeholder="Summary recommendation for the client" />
              </Field>

              <Field label="Pre-requisite Conditions (if Conditional)">
                <Input {...bind('section9.conditions')} placeholder="e.g. Water tank parapet must be waterproofed before mounting" />
              </Field>

              <Field label="Reason / note for the recommendation (optional)">
                <Input {...bind('overrides.overrideReason')} placeholder="e.g. Client requested 25 kW for budget reasons" />
              </Field>
            </section>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-3">
          <span className="text-xs text-slate-500">
            Changes will update calculations, audit history, and regenerate the official PDF. Nothing here is required except the customer name and address.
          </span>
          <div className="flex shrink-0 gap-2">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button loading={busy} disabled={!!conflict} onClick={() => submit(origin, form)} title={conflict ? 'Choose a value for each conflicting field first' : undefined}>
              Save Survey Changes
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

/** Live warnings with the reason for each (the same sentences the server stores and the PDF prints). */
function WarningBox({ title, warnings, none }: { title: string; warnings: string[]; none?: ReactNode }) {
  if (!warnings.length) return none ? <p className="text-xs text-slate-500">{none}</p> : null
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900" role="status">
      <div className="flex items-center gap-1.5 text-sm font-bold"><ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden />{title}</div>
      <ul className="mt-1 list-disc space-y-0.5 pl-6 text-sm">{warnings.map(w => <li key={w}>{w}</li>)}</ul>
      <p className="mt-1 text-xs text-amber-800">A warning never blocks saving.</p>
    </div>
  )
}
