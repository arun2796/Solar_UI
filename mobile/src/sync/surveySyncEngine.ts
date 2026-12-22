import { api, errorMessage, isNetworkError, statusOf } from '../lib/api'
import { authStore, currentEngineerName, currentUserId, hasPermission } from '../lib/auth'
import { PERM } from '../lib/types'
import { surveyDrafts, surveysCache } from '../db'
import { syncStore } from '../lib/store'
import { refreshSurveySettings } from '../lib/surveySettings'
import { backendToSections, toWire, type ServerSurvey } from '../lib/surveyMapping'
import { mergeSurvey, resolveConflicts, sameValue } from '../lib/surveyMerge'
import { localDate, type SurveyDraft } from '../lib/surveyTypes'
import { refreshAssignedSurveys } from './surveyWork'

export { sectionsToBackendData } from '../lib/surveyMapping'

let running = false
let queued = false
let timer: ReturnType<typeof setTimeout> | null = null

export function scheduleSurveySync(ms = 1500) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void runSurveySync()
  }, Math.max(0, ms))
}

/** States the sync leaves alone: done, waiting for the engineer's choice, or refused by the server for this account. */
const PARKED = new Set(['submitted', 'conflict', 'reassigned'])

export async function runSurveySync(): Promise<void> {
  if (running) {
    queued = true
    return
  }
  const owner = currentUserId()
  if (!owner) return
  if (!hasPermission(authStore.get().user, PERM.surveysWork)) return   // site surveys are not switched on for this account

  running = true
  try {
    do {
      queued = false
      const list = await surveyDrafts.all(owner)
      for (const d of list) {
        if (PARKED.has(d.syncState)) continue
        if ((busyUntil.get(d.localId) ?? 0) > Date.now()) continue      // the server asked us to wait
        await syncOneSurvey(d)
      }

      await refreshSurveySettings()                // the admin may have changed the calculation constants
      try {
        const paged = await api.surveys.list({ pageSize: 50 })
        if (paged?.items) await surveysCache.put(paged.items)
      } catch {
        // offline
      }
      await refreshAssignedSurveys(owner)          // tasks and drafts the office assigned or reassigned to this account
    } while (queued)
    // Work still queued (the network was not fully up, the server was busy, photos still to upload): try again by itself,
    // after the server's Retry-After / the backoff when it was busy.
    const left = await surveyDrafts.all(owner)
    const waiting = left.filter(d => d.syncState === 'submitting'
      || (d.syncState === 'local' && (d.dirty === 1 || hasPendingMedia({ ...d, photos: d.photos?.filter(p => !p.error) }))))   // a refused photo waits for the engineer
    if (waiting.length > 0) scheduleSurveySync(Math.max(15_000, ...waiting.map(d => busyUntil.get(d.localId) ?? 0).map(t => t - Date.now())))
  } finally {
    running = false
    // Screens reload on the sync tick: a survey submitted offline then shows as sent (SV number, PDF and sharing).
    syncStore.set(s => ({ tick: s.tick + 1 }))
  }
}

/** After a conflict: the engineer keeps the values they entered; anything they left empty keeps the office's value. */
export async function keepMyVersion(localId: string) {
  await surveyDrafts.patch(localId, { syncState: 'local', forceOverwrite: 1, lastError: null })
  scheduleSurveySync(0)
}

/** After a conflict: take the server's copy for this survey (the phone's unsent changes to it are replaced). */
export async function takeServerVersion(localId: string) {
  const d = await surveyDrafts.get(localId)
  if (!d?.serverId) return
  const remote = (await api.surveys.get(d.serverId)) as ServerSurvey
  const { sections, overrides } = backendToSections(remote, currentEngineerName(), d.sections)
  await surveyDrafts.saveSections(localId, sections, overrides, null)
  const fresh = await surveyDrafts.get(localId)
  if (fresh) await surveyDrafts.applyServerMerge(localId, fresh.editSeq, sections, overrides, remote.version ?? fresh.version, JSON.stringify(wireOf(remote)))
  await surveyDrafts.patch(localId, { syncState: 'synced', lastError: null, forceOverwrite: 0 })
  syncStore.set(s => ({ tick: s.tick + 1 }))
}

export const REASSIGNED_MESSAGE =
  'This survey is no longer yours on the server (reassigned to another engineer, or access removed). Your unsynced changes stay on this phone under your account and are not sent. Contact the office if they are needed.'

const wireOf = (s: ServerSurvey | null | undefined) => ({ data: s?.data ?? null, overrides: s?.overrides ?? null })
const isEmpty = (v: unknown) => v === null || v === undefined || v === ''
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Sent = { version: number; status?: string; surveyRef?: string | null; data?: unknown; overrides?: unknown }

/**
 * Saves (or finishes) the phone's copy. On 409 "modified elsewhere" the server copy is fetched and merged field by field
 * with what this phone last confirmed: edits on one side only are combined, and a phone null never blanks an office
 * value. Real clashes wait for the engineer ("Send my version" keeps their values, "Use office version" takes the
 * server's). Version checks are never skipped: the merged copy is written with the server's newest version.
 */
async function sendFields(d: SurveyDraft, serverId: string, version: number, kind: 'update' | 'submit'): Promise<Sent | 'conflict' | 'already-final'> {
  const editSeq = d.editSeq
  const wire = toWire(d.sections, d.overrides)
  const write = (v: number, w: { data: unknown; overrides: unknown }): Promise<Sent> =>
    kind === 'update' ? api.surveys.update(serverId, v, w.data, w.overrides) : api.surveys.submit(serverId, v, w.data, w.overrides)

  let res: Sent
  try {
    res = await write(version, wire)
  } catch (err) {
    if (statusOf(err) !== 409) throw err
    const remote = (await api.surveys.get(serverId)) as ServerSurvey & { status?: string }
    if (remote?.status && remote.status !== 'draft') {
      // Finished already: our own submit whose reply was lost, or the office closed it. Never resubmitted.
      await surveyDrafts.patch(d.localId, kind === 'submit'
        ? { syncState: 'submitted', submitRequested: 0, surveyNumber: remote.surveyRef ?? d.surveyNumber, version: remote.version ?? version, lastError: null }
        : { syncState: 'conflict', submitRequested: 0, lastError: `This survey is already ${remote.status} on the server. Your copy is kept on this phone.` })
      return kind === 'submit' ? 'already-final' : 'conflict'
    }
    const theirs = wireOf(remote)
    if (sameValue(theirs, wire)) {
      res = await write(remote.version ?? version, wire)              // our own earlier write whose reply was lost
    } else {
      const base = d.serverBase ? JSON.parse(d.serverBase) : null
      const m = mergeSurvey(base, wire, theirs, { protectTheirsFromNulls: true })
      let merged = m.merged
      if (m.conflicts.length > 0) {
        if (d.forceOverwrite !== 1) {
          await surveyDrafts.patch(d.localId, {
            syncState: 'conflict', submitRequested: 0,
            lastError: `Changed in the office too: ${m.conflicts.map(c => c.label).join(', ')}. Your copy is kept on this phone. Choose "Send my version" or "Use office version".`,
          })
          return 'conflict'
        }
        merged = resolveConflicts(merged, m.conflicts, Object.fromEntries(m.conflicts.map(c => [c.path, isEmpty(c.mine) ? 'theirs' : 'mine'])))
      }
      res = await write(remote.version ?? version, merged as { data: unknown; overrides: unknown })
      // bring the office's values into the phone's copy (unless the engineer typed meanwhile: then that goes up next)
      const { sections, overrides } = backendToSections({ ...remote, ...(merged as object) } as ServerSurvey, currentEngineerName(), d.sections)
      await surveyDrafts.applyServerMerge(d.localId, editSeq, sections, overrides, res.version, JSON.stringify(wireOf(res as ServerSurvey)))
      return res
    }
  }
  await surveyDrafts.ackFields(d.localId, editSeq, res.version, JSON.stringify(wireOf(res as ServerSurvey)))
  return res
}

/** The server is busy or briefly unavailable (408, 425, 429, 5xx): kept and retried by itself, never marked failed. */
const isBusy = (err: unknown) => { const st = statusOf(err); return st === 408 || st === 425 || st === 429 || (st !== undefined && st >= 500) }

/** Per survey: retry not before this time (Retry-After, else 5 s doubling up to 10 min). Reset by a good pass. */
const busyUntil = new Map<string, number>()
const busyAttempts = new Map<string, number>()

function noteBusy(localId: string, err: unknown) {
  const n = (busyAttempts.get(localId) ?? 0) + 1
  busyAttempts.set(localId, n)
  const header = Number((err as { response?: { headers?: Record<string, string> } })?.response?.headers?.['retry-after'])
  const wait = Number.isFinite(header) && header > 0 ? Math.min(header * 1000, 10 * 60_000) : Math.min(10 * 60_000, 5000 * 2 ** (n - 1))
  busyUntil.set(localId, Date.now() + wait)
}

/** 403, or 404 for a survey this phone created there: an explicit refusal for this account, never treated as offline. */
const refused = (err: unknown, d: SurveyDraft) => statusOf(err) === 403 || (statusOf(err) === 404 && !!d.serverId)

async function syncOneSurvey(d: SurveyDraft) {
  try {
    await syncSurveySteps(d)
    busyUntil.delete(d.localId)
    busyAttempts.delete(d.localId)
  } catch (err) {
    await handleSyncError(d, err)
  }
}

async function syncSurveySteps(d: SurveyDraft) {
  let serverId = d.serverId
  let version = d.version

  // 0. An assigned task opened offline: start it on the server first, so it is a draft before any edit goes up.
  if (serverId && d.startPending === 1) {
    const started = (await api.surveys.start(serverId)) as ServerSurvey
    version = started.version ?? version
    const base = JSON.stringify(wireOf(started))
    await surveyDrafts.patch(d.localId, { startPending: 0, version, serverBase: base })
    d = { ...d, startPending: 0, version, serverBase: base }
  }

  // 1. Create on the server if not yet created (idempotent on the phone's localId)
  if (!serverId) {
    await surveyDrafts.patch(d.localId, { syncState: 'syncing' })
    const s0 = d.sections?.section0
    const createRes = await api.surveys.create({
      clientLocalId: d.localId,
      clientId: s0?.clientId ?? null,
      customerName: s0?.customerName?.trim() ?? '',     // may be empty on a draft; required only to finish
      siteAddress: s0?.siteAddress?.trim() ?? '',
      siteType: s0?.siteType || 'commercial',
      dateOfVisit: s0?.visitDate || localDate(),
      gpsLatitude: s0?.gpsLat ?? null,
      gpsLongitude: s0?.gpsLng ?? null,
      gpsAccuracy: s0?.gpsAccuracy ?? null,
    })
    serverId = createRes.survey.id as string
    version = createRes.survey.version
    const base = JSON.stringify(wireOf(createRes.survey))
    await surveyDrafts.patch(d.localId, { serverId, version, surveyNumber: createRes.survey.surveyRef, syncState: 'local', serverBase: base })
    d = { ...d, serverId, version, serverBase: base }
  }
  if (!version || version < 1) {
    const remote = await api.surveys.get(serverId)
    version = remote?.version > 0 ? remote.version : 1
    await surveyDrafts.patch(d.localId, { version })
  }

  // 2. Fields. editSeq is read before sending: edits typed during the upload keep the draft dirty.
  if (d.dirty === 1 && d.submitRequested !== 1) {
    await surveyDrafts.patch(d.localId, { syncState: 'syncing' })
    const res = await sendFields(d, serverId, version, 'update')
    if (res === 'conflict' || res === 'already-final') return
    version = res.version
  }

  // 3. Signatures (optional)
  for (const kind of ['engineer', 'customer'] as const) {
    const pending = kind === 'engineer' ? d.engineerSigPending : d.customerSigPending
    const uri = kind === 'engineer' ? d.engineerSigUri : d.customerSigUri
    if (pending === 1 && uri) {
      await api.surveys.signature(serverId, kind, uri)
      await surveyDrafts.ackSignature(d.localId, kind, uri)      // replaced meanwhile → stays pending
    }
  }

  // 4. Photos (optional): deletions first, then each new photo exactly once. The phone's photo id goes up with it,
  //    so a retry after a lost reply returns the stored photo instead of adding a second one.
  for (const photoId of d.pendingPhotoDeletes ?? []) {
    try { await api.surveys.deletePhoto(serverId, photoId) } catch (err) { if (statusOf(err) !== 404) throw err }
    await surveyDrafts.ackPhotoDelete(d.localId, photoId)
  }
  const failedPhotos: string[] = []
  for (const p of d.photos ?? []) {
    if (p.pending !== 1 || !p.localUri) continue
    try {
      const uploaded = await api.surveys.photo(serverId, {
        sectionNumber: mapSectionToNumber(p.section),
        tag: p.section,
        caption: p.caption,
        latitude: p.latitude,
        longitude: p.longitude,
        takenAt: p.capturedAt,
        fileUri: p.localUri,
        clientPhotoId: UUID.test(p.id) ? p.id : null,
      })
      await surveyDrafts.ackPhoto(d.localId, p.id, uploaded?.id ?? null)
    } catch (err) {
      if (isNetworkError(err) || isBusy(err) || refused(err, d)) throw err
      // The server refused this file (e.g. not a readable image): keep it on the phone to retry or remove.
      await surveyDrafts.markPhotoError(d.localId, p.id, errorMessage(err))
      failedPhotos.push(p.section)
    }
  }
  if (failedPhotos.length > 0 && d.submitRequested === 1) {
    await surveyDrafts.patch(d.localId, {
      syncState: 'local', submitRequested: 0,
      lastError: `Not finished: ${failedPhotos.length} photo(s) could not be uploaded. Retry or remove them (photos are optional), then finish again.`,
    })
    return
  }

  // 5. Finish, after every pending photo and signature is on the server. Submitted only when the API says so.
  //    Media added, replaced or removed while this pass was uploading goes up first: read the queues again.
  if (d.submitRequested === 1) {
    const fresh = await surveyDrafts.get(d.localId)
    if (fresh && hasPendingMedia(fresh)) {
      if (fresh.photos?.some(p => p.pending === 1 && p.error)) {
        await surveyDrafts.patch(d.localId, {
          syncState: 'local', submitRequested: 0,
          lastError: 'Not finished: a photo could not be uploaded. Retry or remove it (photos are optional), then finish again.',
        })
        return
      }
      scheduleSurveySync(500)        // the next pass uploads them, then finishes
      return
    }

    await surveyDrafts.patch(d.localId, { syncState: 'submitting' })
    try {
      const submitted = await sendFields(d, serverId, version, 'submit')
      if (submitted === 'conflict' || submitted === 'already-final') return
      if (submitted.status && submitted.status === 'draft') throw new Error('The server did not confirm the survey as final.')
      await surveyDrafts.patch(d.localId, { syncState: 'submitted', submitRequested: 0, surveyNumber: submitted.surveyRef ?? d.surveyNumber, lastError: null })
    } catch (err) {
      // The server refused the survey as it is (e.g. customer name missing): back to a draft the engineer can fix.
      if (statusOf(err) === 400 || statusOf(err) === 422) {
        await surveyDrafts.patch(d.localId, { syncState: 'local', submitRequested: 0, lastError: `Not finished: ${errorMessage(err)}` })
        return
      }
      throw err
    }
  } else if (d.dirty !== 1 && failedPhotos.length === 0) {
    await surveyDrafts.patch(d.localId, { syncState: 'synced', lastError: null })
  }
}

async function handleSyncError(d: SurveyDraft, err: unknown) {
  d = (await surveyDrafts.get(d.localId)) ?? d     // after a create in this pass it has its server id
  if (refused(err, d)) {
    await surveyDrafts.patch(d.localId, { syncState: 'reassigned', submitRequested: 0, lastError: REASSIGNED_MESSAGE })
    return
  }
  // Offline, server unreachable or busy: keep the work and try again later. Anything else needs the engineer's attention.
  const busy = isBusy(err)
  if (busy) noteBusy(d.localId, err)
  await surveyDrafts.patch(d.localId, {
    syncState: isNetworkError(err) || busy ? (d.submitRequested === 1 ? 'submitting' : 'local') : 'failed',
    lastError: isNetworkError(err) ? null : busy ? `The server is busy (HTTP ${statusOf(err)}). Your work is kept and sent again automatically.` : errorMessage(err),
  })
}

/** Anything on the phone that still has to reach the server before the survey can be finished. */
export function hasPendingMedia(d: Pick<SurveyDraft, 'photos' | 'pendingPhotoDeletes' | 'engineerSigPending' | 'customerSigPending' | 'engineerSigUri' | 'customerSigUri'>): boolean {
  return (d.pendingPhotoDeletes?.length ?? 0) > 0
    || (d.photos ?? []).some(p => p.pending === 1 && !!p.localUri)
    || (d.engineerSigPending === 1 && !!d.engineerSigUri)
    || (d.customerSigPending === 1 && !!d.customerSigUri)
}

function mapSectionToNumber(section: string): number {
  switch (section) {
    case 'eb_bill':
      return 2
    case 'roof':
      return 3
    case 'shadow':
      return 4
    case 'panel_mdb':
    case 'eb_meter':
      return 5
    case 'id_proof':
      return 7
    default:
      return 3
  }
}

export const surveySyncEngine = {
  syncNow: runSurveySync,
  schedule: scheduleSurveySync,
}
