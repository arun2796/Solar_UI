import { api, isNetworkError, statusOf } from '../lib/api'
import { currentEngineerName, currentUserId } from '../lib/auth'
import { assignedTasksCache, surveyDrafts } from '../db'
import { syncStore } from '../lib/store'
import { backendToSections, calculateSections, type ServerSurvey } from '../lib/surveyMapping'
import { currentMathSettings } from '../lib/surveySettings'
import { defaultSurveySections, localDate, type AssignedSurveyTask, type CustomerType, type SiteType, type SurveyDraft, type SurveyPhotoLocal } from '../lib/surveyTypes'
import { generateUuid } from '../lib/types'

/* ------------------------------------------------------------------------------------------------------------------
 * The engineer's open survey work, from one place for the list AND its badge:
 *  - server tasks and drafts assigned (or reassigned) to this account: GET /surveys/assigned, cached per account;
 *  - this account's own drafts on the phone (including ones never synced).
 * One entry per survey: a phone draft and its server task are matched by server id.
 * ---------------------------------------------------------------------------------------------------------------- */

export interface OpenSurveyItem {
  key: string                       // server id, or the phone's localId for a survey not on the server yet
  serverId: string | null
  localId: string | null
  surveyRef: string | null
  customerName: string
  siteAddress: string
  plannedVisitDate: string | null
  /** assigned = to start; draft = to continue; plus the phone's sync state when it has a copy. */
  status: 'assigned' | 'draft'
  phoneState: SurveyDraft['syncState'] | null
  lastError: string | null
  updatedAt: string
  task: AssignedSurveyTask | null
}

export async function refreshAssignedSurveys(owner = currentUserId()): Promise<AssignedSurveyTask[] | null> {
  if (!owner) return null
  try {
    const all: AssignedSurveyTask[] = []
    for (let page = 1; page <= 10; page++) {
      const r = await api.surveys.assignedPage(page, 100)
      all.push(...r.items)
      if (all.length >= r.total || r.items.length === 0) break
    }
    await assignedTasksCache.replaceAll(owner, all)
    return all
  } catch {
    return null                                            // offline: the cached list stays
  }
}

export async function loadOpenSurveys(owner: string): Promise<OpenSurveyItem[]> {
  const [tasks, drafts] = await Promise.all([assignedTasksCache.all(owner), surveyDrafts.all(owner)])
  const byServer = new Map<string, SurveyDraft>()
  for (const d of drafts) if (d.serverId && !byServer.has(d.serverId)) byServer.set(d.serverId, d)

  const items: OpenSurveyItem[] = []
  const seen = new Set<string>()
  for (const t of tasks) {
    if (t.status !== 'assigned' && t.status !== 'draft') continue
    const d = byServer.get(t.id) ?? null
    if (d?.syncState === 'submitted') continue
    seen.add(t.id)
    items.push({
      key: t.id, serverId: t.id, localId: d?.localId ?? null, surveyRef: t.surveyRef ?? d?.surveyNumber ?? null,
      customerName: d?.customerName || displayName(t), siteAddress: d?.siteAddress || t.siteAddress || '',
      plannedVisitDate: t.plannedVisitDate ?? null, status: d || t.status === 'draft' ? 'draft' : 'assigned',
      phoneState: d?.syncState ?? null, lastError: d?.lastError ?? null, updatedAt: d?.localUpdatedAt ?? t.updatedAt, task: t,
    })
  }
  for (const d of drafts) {
    if (d.syncState === 'submitted' || (d.serverId && seen.has(d.serverId))) continue
    items.push({
      key: d.serverId ?? d.localId, serverId: d.serverId, localId: d.localId, surveyRef: d.surveyNumber,
      customerName: d.customerName || 'Untitled survey', siteAddress: d.siteAddress, plannedVisitDate: null, status: 'draft',
      phoneState: d.syncState, lastError: d.lastError, updatedAt: d.localUpdatedAt, task: null,
    })
  }
  // to continue first, then by visit date / last change
  return items.sort((a, b) => (a.status === b.status ? 0 : a.status === 'draft' ? -1 : 1)
    || (a.plannedVisitDate ?? '9999').localeCompare(b.plannedVisitDate ?? '9999') || b.updatedAt.localeCompare(a.updatedAt))
}

export function displayName(t: Pick<AssignedSurveyTask, 'customerType' | 'companyName' | 'contactPerson'> & { customerName?: string }): string {
  return t.customerType === 'Commercial'
    ? (t.companyName || t.contactPerson || t.customerName || 'Commercial client')
    : (t.contactPerson || t.companyName || t.customerName || 'Individual customer')
}

export class SurveyOpenError extends Error {}

/**
 * Opens a server survey on this phone and returns the local id to edit:
 *  - this account already has a copy → that copy (never a second one);
 *  - online → the full server record (answers, chosen kW, overrides, observations, photo references, version) is loaded
 *    into an owner-scoped draft; an assigned task is started first. Never a blank form over existing data;
 *  - offline → an assigned task (nothing entered yet) starts on the phone and POST /start is replayed on reconnect;
 *    a draft with answers on the server cannot be continued until they can be loaded (a phone only receives what the
 *    server has);
 *  - refused (403/404) → an error; no local copy is made.
 */
export async function openServerSurvey(serverId: string): Promise<string> {
  const owner = currentUserId()
  if (!owner) throw new SurveyOpenError('Sign in again to open this survey.')
  const existing = await surveyDrafts.findByServerId(serverId, owner)
  if (existing) return existing.localId

  let remote: (ServerSurvey & { status?: string; photos?: any[] }) | null = null
  try {
    remote = await api.surveys.get(serverId)
    if (remote?.status === 'assigned') remote = await api.surveys.start(serverId)
  } catch (err) {
    if (statusOf(err) === 403 || statusOf(err) === 404) {
      await assignedTasksCache.remove(serverId)
      syncStore.set(s => ({ tick: s.tick + 1 }))
      throw new SurveyOpenError('This survey is not assigned to you any more (the office may have reassigned it). Pull to refresh.')
    }
    if (!isNetworkError(err)) throw err
    remote = null
  }

  const again = await surveyDrafts.findByServerId(serverId, owner)   // opened twice quickly: still one copy
  if (again) return again.localId

  if (remote) {
    if (remote.status && remote.status !== 'draft') throw new SurveyOpenError(`This survey is already ${remote.status}. Open it from History.`)
    const { sections, overrides } = backendToSections(remote, currentEngineerName(), null, localDate())
    const photos: SurveyPhotoLocal[] = (remote.photos ?? []).map(p => ({
      id: p.clientPhotoId ?? p.id, localUri: '', remoteUrl: null, section: p.tag ?? 'general', caption: p.caption ?? null,
      latitude: p.gpsLatitude ?? null, longitude: p.gpsLongitude ?? null, capturedAt: p.takenAt ?? p.createdAt, pending: 0, serverId: p.id,
    }))
    const d = await surveyDrafts.createFromServer({
      localId: generateUuid(), ownerUserId: owner, serverId, surveyNumber: remote.surveyRef ?? null, version: remote.version ?? 1,
      sections, overrides, calculations: calculateSections(sections, overrides, currentMathSettings()), photos,
      serverBase: JSON.stringify({ data: remote.data ?? null, overrides: remote.overrides ?? null }),
      engineerSigned: !!remote.engineerSignaturePath, customerSigned: !!remote.customerSignaturePath,
    })
    await assignedTasksCache.put(owner, [{ ...(await assignedTasksCache.get(owner, serverId) ?? {}), ...remote, status: 'draft' } as AssignedSurveyTask])
    syncStore.set(s => ({ tick: s.tick + 1 }))
    return d.localId
  }

  // Offline
  const task = await assignedTasksCache.get(owner, serverId)
  if (!task) throw new SurveyOpenError('This survey is not on this phone yet. Connect to the internet and pull to refresh.')
  if (task.status !== 'assigned')
    throw new SurveyOpenError('This survey already has answers saved on the server. Connect to the internet once to load them, then continue it here — starting a blank copy would overwrite them.')

  const sections = defaultSurveySections(currentEngineerName())
  sections.section0.customerName = displayName(task)
  sections.section0.siteAddress = task.siteAddress || ''
  sections.section0.visitDate = task.plannedVisitDate || localDate()
  sections.section0.siteType = (task.siteType as SiteType) || 'commercial'
  sections.section0.gpsLat = task.gpsLatitude ?? null
  sections.section0.gpsLng = task.gpsLongitude ?? null
  sections.section1.contactPerson = task.contactPerson || ''
  sections.section1.contactPhone = task.contactPhone || ''
  sections.section1.customerType = (task.customerType === 'Commercial' ? 'Commercial' : task.customerType ? 'Residential' : null) as CustomerType | null
  const d = await surveyDrafts.create({
    localId: generateUuid(), ownerUserId: owner, serverId, surveyNumber: task.surveyRef ?? null, version: task.version ?? 1,
    customerName: sections.section0.customerName, siteAddress: sections.section0.siteAddress, sections,
  })
  await surveyDrafts.patch(d.localId, { startPending: 1 })
  syncStore.set(s => ({ tick: s.tick + 1 }))
  return d.localId
}
