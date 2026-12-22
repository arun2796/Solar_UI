import * as SQLite from 'expo-sqlite'
import * as FileSystem from 'expo-file-system/legacy'
import { defaultSurveySections } from '../lib/surveyTypes'
import type { AssignedSurveyTask, SurveyCalculations, SurveyDraft, SurveyOverrides, SurveyPhotoLocal, SurveySections } from '../lib/surveyTypes'
import { db, queuedWrites, serialWrite } from './index'
export type { SurveyDraft }

/* ------------------------------------------------------------------------------------------------------------------
 * Site survey storage, in the same SQLite database as the maintenance drafts (solar-maintenance.db), so one app keeps
 * both kinds of work. Tables are created on first use and only ever gain columns (never dropped or rebuilt).
 * One row per survey draft / cached item; nested objects are JSON text columns.
 * ---------------------------------------------------------------------------------------------------------------- */

/** [column, SQL type, stored as JSON text] */
type Col = [string, string, boolean?]

const SURVEY_COLS: Col[] = [
  ['localId', 'text primary key not null'],
  ['ownerUserId', 'text'],
  ['serverId', 'text'],
  ['surveyNumber', 'text'],
  ['customerName', 'text'],
  ['siteAddress', 'text'],
  ['sections', 'text', true],
  ['overrides', 'text', true],
  ['calculations', 'text', true],
  ['version', 'integer default 0'],
  ['dirty', 'integer default 1'],
  ['editSeq', 'integer default 0'],
  ['syncState', "text default 'local'"],
  ['engineerSigUri', 'text'],
  ['engineerSigPending', 'integer default 0'],
  ['customerSigUri', 'text'],
  ['customerSigPending', 'integer default 0'],
  ['photos', "text default '[]'", true],
  ['submitRequested', 'integer default 0'],
  ['lastError', 'text'],
  ['attempts', 'integer default 0'],
  ['nextAttemptAt', 'text'],
  ['localUpdatedAt', 'text'],
  ['createdAt', 'text'],
  ['pendingPhotoDeletes', 'text', true],
  ['forceOverwrite', 'integer'],
  ['serverBase', 'text'],          // { data, overrides } JSON as the server last confirmed it (merge base on 409)
  ['startPending', 'integer'],     // 1 = assigned task opened offline: replay POST /start first
]
/** Optional SurveyDraft properties: a null column means the property is absent. */
const SURVEY_OPTIONAL = new Set(['pendingPhotoDeletes', 'forceOverwrite', 'serverBase', 'startPending'])

type Row = Record<string, any>

let _ready: Promise<SQLite.SQLiteDatabase> | null = null
function database(): Promise<SQLite.SQLiteDatabase> {
  if (!_ready) {
    _ready = setup().catch(err => {
      _ready = null   // let the next call try again
      throw err
    })
  }
  return _ready
}

async function setup(): Promise<SQLite.SQLiteDatabase> {
  const d = await db()
  await d.execAsync(`
    create table if not exists survey_drafts (${SURVEY_COLS.map(([c, t]) => `${c} ${t}`).join(', ')});
    create table if not exists surveys_cache (id text primary key not null, json text not null, cachedAt text);
    create table if not exists assigned_tasks (id text primary key not null, json text not null, cachedAt text);
    create index if not exists survey_drafts_owner on survey_drafts (ownerUserId);
    create index if not exists survey_drafts_server on survey_drafts (serverId);
  `)
  const have = new Set((await d.getAllAsync<{ name: string }>('pragma table_info(survey_drafts)')).map(c => c.name))
  for (const [name, type] of SURVEY_COLS) {
    if (!have.has(name)) await d.execAsync(`alter table survey_drafts add column ${name} ${type.replace(/primary key|not null/g, '')}`)
  }
  // A survey that exists on the server has at least version 1.
  await d.runAsync('update survey_drafts set version = 1 where serverId is not null and (version is null or version < 1)')
  return d
}

/* ---------------------------------------------------- helpers ---------------------------------------------------- */

const now = () => new Date().toISOString()

const deleteFile = (uri?: string | null) => {
  if (!uri) return
  try {
    FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
  } catch {
    /* already gone */
  }
}

/**
 * All writes run one after another on the single connection, so a read-modify-write (photos list, signatures) can never
 * interleave with another write. Reads wait for the writes already queued, so they see every change made before them.
 */
function write<T>(task: (d: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  return serialWrite(async () => task(await database()))   // the queue shared with the maintenance store (./index)
}
async function reader(): Promise<SQLite.SQLiteDatabase> {
  const queued = queuedWrites()
  const d = await database()
  await queued
  return d
}

function toBind(v: unknown, json: boolean | undefined): SQLite.SQLiteBindValue {
  if (v === undefined || v === null) return null
  if (json) return JSON.stringify(v)
  if (typeof v === 'object') return JSON.stringify(v)
  return v as SQLite.SQLiteBindValue
}

function parseJson<T>(text: unknown, fallback: () => T): T {
  if (typeof text !== 'string') return fallback()
  try {
    return JSON.parse(text) as T
  } catch (err) {
    console.warn('[Storage] Unreadable JSON column; using a default', err)
    return fallback()
  }
}

/** Inserts the columns of `obj` that are set; the rest take the column defaults. */
async function insertRow(d: SQLite.SQLiteDatabase, verb: 'insert or ignore' | 'insert or replace', tableName: string, cols: Col[], obj: Record<string, any>) {
  const names: string[] = []
  const vals: SQLite.SQLiteBindValue[] = []
  for (const [name, , json] of cols) {
    if (obj[name] === undefined) continue
    names.push(name)
    vals.push(toBind(obj[name], json))
  }
  await d.runAsync(`${verb} into ${tableName} (${names.join(', ')}) values (${names.map(() => '?').join(', ')})`, ...vals)
}

/** Builds `a = ?, b = ?` for the known columns in `p` (unknown keys are ignored). */
function setClause(cols: Col[], p: Record<string, any>): { sql: string; vals: SQLite.SQLiteBindValue[] } {
  const parts: string[] = []
  const vals: SQLite.SQLiteBindValue[] = []
  for (const [key, v] of Object.entries(p)) {
    const col = cols.find(c => c[0] === key)
    if (!col || key === 'localId') {
      if (key !== 'localId') console.warn(`[Storage] Ignoring unknown column ${key}`)
      continue
    }
    parts.push(`${key} = ?`)
    vals.push(toBind(v, col[2]))
  }
  return { sql: parts.join(', '), vals }
}

const byText = (get: (x: any) => string | null | undefined, desc = false) => (a: any, b: any) =>
  desc ? (get(b) || '').localeCompare(get(a) || '') : (get(a) || '').localeCompare(get(b) || '')

function toSurvey(r: Row): SurveyDraft {
  const out: Row = {}
  for (const [name, , json] of SURVEY_COLS) {
    const v = r[name]
    if (v === null && SURVEY_OPTIONAL.has(name)) continue
    if (!json) out[name] = v
    else if (name === 'sections') out[name] = parseJson(v, () => defaultSurveySections())
    else if (name === 'overrides') out[name] = parseJson(v, () => ({ capacityKw: null, numberOfPanels: null, monthlySavingsRs: null, overrideReason: null }))
    else if (name === 'calculations') out[name] = parseJson(v, () => null)
    else out[name] = parseJson(v, () => [])
  }
  if (out.serverId && (!out.version || out.version < 1)) out.version = 1
  return out as SurveyDraft
}

const getSurveyRow = async (d: SQLite.SQLiteDatabase, localId: string) => {
  const r = await d.getFirstAsync<Row>('select * from survey_drafts where localId = ?', localId)
  return r ? toSurvey(r) : null
}

/* ------------------------------------------------------ caches ------------------------------------------------------ */

/** Upsert that keeps the row's position (rowid), like re-assigning an existing key of a JS object. */
const upsertJson = (db: SQLite.SQLiteDatabase, tableName: string, id: string, value: unknown, t: string) =>
  db.runAsync(`insert into ${tableName} (id, json, cachedAt) values (?,?,?) on conflict(id) do update set json = excluded.json, cachedAt = excluded.cachedAt`,
    id, JSON.stringify(value), t)

async function allJson<T>(tableName: string): Promise<T[]> {
  const rows = await (await reader()).getAllAsync<{ json: string }>(`select json from ${tableName} order by rowid`)
  const out: T[] = []
  for (const r of rows) {
    const v = parseJson<T | null>(r.json, () => null)
    if (v != null) out.push(v)
  }
  return out
}

async function getJson<T>(tableName: string, id: string): Promise<T | null> {
  if (id == null) return null
  const r = await (await reader()).getFirstAsync<{ json: string }>(`select json from ${tableName} where id = ?`, id)
  return r ? parseJson<T | null>(r.json, () => null) : null
}

/* --------------------------------------------------- survey drafts --------------------------------------------------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const surveyDrafts = {
  async all(owner: string): Promise<SurveyDraft[]> {
    const rows = await (await reader()).getAllAsync<Row>('select * from survey_drafts where ownerUserId = ? order by rowid', owner)
    return rows.map(toSurvey).sort(byText(s => s.localUpdatedAt, true))
  },

  async get(localId: string): Promise<SurveyDraft | null> {
    if (!localId || localId === 'new') return null
    return getSurveyRow(await reader(), localId)
  },

  /** This account's copy of a server survey. Owner-scoped: another account's work on the same phone is never returned. */
  async findByServerId(serverId: string, owner: string | null | undefined): Promise<SurveyDraft | null> {
    if (!serverId || !owner) return null
    const r = await (await reader()).getFirstAsync<Row>('select * from survey_drafts where serverId = ? and ownerUserId = ? order by rowid limit 1', serverId, owner)
    return r ? toSurvey(r) : null
  },

  /**
   * A survey loaded from the server onto this phone (a reassigned draft, or a draft started on another phone): every
   * answer, override, version and synced photo reference, owner-scoped, clean (nothing to upload yet).
   */
  async createFromServer(d: {
    localId: string
    ownerUserId: string
    serverId: string
    surveyNumber: string | null
    version: number
    sections: SurveySections
    overrides: SurveyOverrides
    calculations: SurveyCalculations | null
    photos: SurveyPhotoLocal[]
    serverBase: string
    engineerSigned: boolean
    customerSigned: boolean
  }): Promise<SurveyDraft> {
    const t = now()
    const item: SurveyDraft = {
      localId: d.localId, ownerUserId: d.ownerUserId, serverId: d.serverId, surveyNumber: d.surveyNumber,
      customerName: d.sections.section0.customerName || 'Untitled Survey', siteAddress: d.sections.section0.siteAddress || '',
      sections: d.sections, overrides: d.overrides, calculations: d.calculations, version: d.version > 0 ? d.version : 1,
      dirty: 0, editSeq: 0, syncState: 'synced',
      // a signature already on the server: no local file, nothing to upload
      engineerSigUri: null, engineerSigPending: 0, customerSigUri: null, customerSigPending: 0,
      photos: d.photos, submitRequested: 0, lastError: null, attempts: 0, nextAttemptAt: null,
      localUpdatedAt: t, createdAt: t, serverBase: d.serverBase,
    }
    await write(db => insertRow(db, 'insert or ignore', 'survey_drafts', SURVEY_COLS, item))
    return (await getSurveyRow(await reader(), d.localId)) ?? item
  },

  /**
   * Newer server values merged into this phone's copy. When nothing was typed since `editSeq`, the copy becomes the
   * merged one and is clean; otherwise the newer typing wins and stays dirty (it goes up, merged again, on the next sync).
   */
  async applyServerMerge(localId: string, editSeq: number, sections: SurveySections, overrides: SurveyOverrides, version: number, serverBase: string): Promise<boolean> {
    return write(async db => {
      const cur = await getSurveyRow(db, localId)
      if (!cur) return false
      if (cur.editSeq !== editSeq) {
        await db.runAsync('update survey_drafts set version = ?, serverBase = ? where localId = ?', version, serverBase, localId)
        return false
      }
      await db.runAsync(`update survey_drafts set sections = ?, overrides = ?, customerName = ?, siteAddress = ?, version = ?, serverBase = ?,
        dirty = 0, lastError = null, forceOverwrite = 0,
        syncState = case when coalesce(submitRequested, 0) = 1 then syncState else 'synced' end where localId = ?`,
        JSON.stringify(sections), JSON.stringify(overrides), sections.section0.customerName || 'Untitled Survey', sections.section0.siteAddress || '',
        version, serverBase, localId)
      return true
    })
  },

  /** A photo upload failed for a reason other than the connection: it stays pending (retry) or can be removed. */
  async markPhotoError(localId: string, photoId: string, error: string | null) {
    await write(async db => {
      const s = await getSurveyRow(db, localId)
      if (!s) return
      const photos = (s.photos || []).map(p => (p.id === photoId ? { ...p, error } : p))
      await db.runAsync('update survey_drafts set photos = ? where localId = ?', JSON.stringify(photos), localId)
    })
  },

  async create(d: {
    localId: string
    ownerUserId: string | null
    serverId?: string | null
    surveyNumber?: string | null
    version?: number
    customerName: string
    siteAddress: string
    sections: SurveySections
  }): Promise<SurveyDraft> {
    const t = now()
    const initialVersion = (d.version && d.version > 0) ? d.version : (d.serverId ? 1 : 0)
    const item: SurveyDraft = {
      localId: d.localId,
      ownerUserId: d.ownerUserId ?? null,
      serverId: d.serverId ?? null,
      surveyNumber: d.surveyNumber ?? null,
      customerName: d.customerName,
      siteAddress: d.siteAddress,
      sections: d.sections,
      overrides: { capacityKw: null, numberOfPanels: null, overrideReason: null },
      calculations: null,
      version: initialVersion,
      dirty: 1,
      editSeq: 0,
      syncState: 'local',
      engineerSigUri: null,
      engineerSigPending: 0,
      customerSigUri: null,
      customerSigPending: 0,
      photos: [],
      submitRequested: 0,
      lastError: null,
      attempts: 0,
      nextAttemptAt: null,
      localUpdatedAt: t,
      createdAt: t,
    }
    await write(db => insertRow(db, 'insert or replace', 'survey_drafts', SURVEY_COLS, item))
    return { ...item }
  },

  /** Autosave: stores the sections (and overrides/calculations when given), marks dirty, bumps editSeq. */
  async saveSections(
    localId: string,
    sections: SurveySections,
    overrides?: SurveyOverrides | null,
    calculations?: SurveyCalculations | null
  ) {
    if (!localId || localId === 'new') return
    const custName = sections?.section0?.customerName || sections?.section1?.contactPerson || 'Untitled Survey'
    const siteAddr = sections?.section0?.siteAddress || ''
    const sets = ['sections = ?', 'customerName = ?', 'siteAddress = ?']
    const vals: SQLite.SQLiteBindValue[] = [JSON.stringify(sections), custName, siteAddr]
    if (overrides) { sets.push('overrides = ?'); vals.push(JSON.stringify(overrides)) }
    if (calculations !== undefined) { sets.push('calculations = ?'); vals.push(calculations === null ? null : JSON.stringify(calculations)) }
    await write(db => db.runAsync(`update survey_drafts set ${sets.join(', ')}, dirty = 1, editSeq = coalesce(editSeq, 0) + 1, localUpdatedAt = ?,
      syncState = case when syncState in ('synced','failed') then 'local' else syncState end
      where localId = ? and coalesce(syncState, '') not in ('submitting','submitted','reassigned')`, ...vals, now(), localId))
  },

  /** A signature reached the server. Still pending if it was replaced while uploading (the newer one goes up next). */
  async ackSignature(localId: string, kind: 'engineer' | 'customer', uploadedUri: string) {
    const col = kind === 'engineer' ? 'engineerSig' : 'customerSig'
    await write(db => db.runAsync(`update survey_drafts set ${col}Pending = 0 where localId = ? and ${col}Uri = ?`, localId, uploadedUri))
  },

  async setSignature(localId: string, kind: 'engineer' | 'customer', uri: string): Promise<boolean> {
    if (!localId || localId === 'new') return false
    return write(async db => {
      const s = await getSurveyRow(db, localId)
      if (!s || s.syncState === 'submitted' || s.syncState === 'submitting') {
        deleteFile(uri)
        return false
      }
      const col = kind === 'engineer' ? 'engineerSig' : 'customerSig'
      await db.runAsync(`update survey_drafts set ${col}Uri = ?, ${col}Pending = 1, editSeq = coalesce(editSeq, 0) + 1, localUpdatedAt = ?,
        syncState = case when syncState in ('synced','failed') then 'local' else syncState end where localId = ?`, uri, now(), localId)
      const old = kind === 'engineer' ? s.engineerSigUri : s.customerSigUri
      if (old && old !== uri) deleteFile(old)
      return true
    })
  },

  async addPhoto(localId: string, photo: SurveyPhotoLocal) {
    if (!localId || localId === 'new') return
    await write(async db => {
      const s = await getSurveyRow(db, localId)
      if (!s) return
      const photos = [...(s.photos || []).filter(p => p.id !== photo.id), photo]
      await db.runAsync('update survey_drafts set photos = ?, dirty = 1, editSeq = coalesce(editSeq, 0) + 1, localUpdatedAt = ? where localId = ?',
        JSON.stringify(photos), now(), localId)
    })
  },

  async removePhoto(localId: string, photoId: string) {
    if (!localId || localId === 'new') return
    await write(async db => {
      const s = await getSurveyRow(db, localId)
      if (!s) return
      const target = (s.photos || []).find(p => p.id === photoId)
      const photos = (s.photos || []).filter(p => p.id !== photoId)
      const sets = ['photos = ?']
      const vals: SQLite.SQLiteBindValue[] = [JSON.stringify(photos)]
      // Delete it on the server too: by its server id once uploaded; by the phone's photo id while an upload may be in
      // flight or its reply was lost (the server matches either; "not found" is fine).
      const serverRef = target?.serverId ?? (target && s.serverId && UUID_RE.test(target.id) ? target.id : null)
      if (serverRef && !(s.pendingPhotoDeletes || []).includes(serverRef)) {
        sets.push('pendingPhotoDeletes = ?')
        vals.push(JSON.stringify([...(s.pendingPhotoDeletes || []), serverRef]))
      }
      await db.runAsync(`update survey_drafts set ${sets.join(', ')}, dirty = 1, editSeq = coalesce(editSeq, 0) + 1, localUpdatedAt = ? where localId = ?`,
        ...vals, now(), localId)
      if (target?.localUri) deleteFile(target.localUri)
    })
  },

  /** Unconditional bookkeeping update (server ids, versions, states): only the columns given are written. */
  async patch(localId: string, p: Partial<Omit<SurveyDraft, 'sections' | 'overrides' | 'calculations' | 'photos'>>) {
    if (!localId || localId === 'new') return
    const { sql, vals } = setClause(SURVEY_COLS, p)
    if (!sql) return
    await write(db => db.runAsync(`update survey_drafts set ${sql} where localId = ?`, ...vals, localId))
  },

  /**
   * The server accepted the fields sent at `editSeq`. The draft is clean only if nothing was edited meanwhile;
   * otherwise it stays dirty so the newer edits go up on the next sync.
   */
  async ackFields(localId: string, editSeq: number, version: number, serverBase?: string | null) {
    await write(db => db.runAsync(`update survey_drafts set version = ?, lastError = null, forceOverwrite = 0, serverBase = coalesce(?, serverBase),
      dirty = case when editSeq = ? then 0 else dirty end,
      syncState = case when editSeq = ? and coalesce(syncState, '') <> 'submitting' and coalesce(submitRequested, 0) <> 1 then 'synced' else syncState end
      where localId = ?`, version, serverBase ?? null, editSeq, editSeq, localId))
  },

  /** A photo reached the server: never upload it again, and remember its server id. */
  async ackPhoto(localId: string, photoId: string, serverPhotoId: string | null) {
    await write(async db => {
      const s = await getSurveyRow(db, localId)
      if (!s) return
      if (!(s.photos || []).some(p => p.id === photoId)) {
        // Removed on the phone while it was uploading: delete the uploaded copy on the next sync.
        const queue = s.pendingPhotoDeletes || []
        if (serverPhotoId && !queue.includes(serverPhotoId) && !queue.includes(photoId))
          await db.runAsync('update survey_drafts set pendingPhotoDeletes = ?, dirty = 1 where localId = ?', JSON.stringify([...queue, serverPhotoId]), localId)
        return
      }
      const photos = (s.photos || []).map(p => (p.id === photoId ? { ...p, pending: 0, serverId: serverPhotoId, error: null } : p))
      await db.runAsync('update survey_drafts set photos = ? where localId = ?', JSON.stringify(photos), localId)
    })
  },

  async ackPhotoDelete(localId: string, serverPhotoId: string) {
    await write(async db => {
      const s = await getSurveyRow(db, localId)
      if (!s) return
      const rest = (s.pendingPhotoDeletes || []).filter(id => id !== serverPhotoId)
      await db.runAsync('update survey_drafts set pendingPhotoDeletes = ? where localId = ?', JSON.stringify(rest), localId)
    })
  },

  async remove(localId: string) {
    if (!localId || localId === 'new') return
    await write(async db => {
      const s = await getSurveyRow(db, localId)
      if (!s) return
      await db.runAsync('delete from survey_drafts where localId = ?', localId)
      deleteFile(s.engineerSigUri)
      deleteFile(s.customerSigUri)
      for (const p of s.photos || []) deleteFile(p.localUri)
    })
  },

  async countUnsynced(owner: string): Promise<number> {
    const r = await (await reader()).getFirstAsync<{ n: number }>(`select count(*) as n from survey_drafts where ownerUserId = ?
      and coalesce(syncState, '') not in ('synced','submitted')`, owner)
    return r?.n ?? 0
  },
}

export const surveysCache = {
  async put(list: any[]) {
    await write(db => db.withTransactionAsync(async () => {
      const t = now()
      for (const s of list) if (s && s.id) await upsertJson(db, 'surveys_cache', s.id, s, t)
    }))
  },

  async all(): Promise<any[]> {
    return allJson<any>('surveys_cache')
  },

  async get(id: string): Promise<any | null> {
    return getJson<any>('surveys_cache', id)
  },
}

/**
 * The engineer's open server work (assigned tasks and drafts, GET /surveys/assigned), kept for offline use.
 * Owner-scoped: each row remembers the account it was loaded for, so a second account on the same phone never sees it.
 */
export const assignedTasksCache = {
  async replaceAll(owner: string, list: AssignedSurveyTask[]) {
    await write(db => db.withTransactionAsync(async () => {
      const t = now()
      await db.runAsync(`delete from assigned_tasks where json_extract(json, '$.ownerUserId') = ? or json_extract(json, '$.ownerUserId') is null`, owner)
      for (const task of list) if (task && task.id) await upsertJson(db, 'assigned_tasks', task.id, { ...task, ownerUserId: owner }, t)
    }))
  },

  async put(owner: string, list: AssignedSurveyTask[]) {
    await write(db => db.withTransactionAsync(async () => {
      const t = now()
      for (const task of list) if (task && task.id) await upsertJson(db, 'assigned_tasks', task.id, { ...task, ownerUserId: owner }, t)
    }))
  },

  async remove(id: string) {
    await write(db => db.runAsync('delete from assigned_tasks where id = ?', id))
  },

  async all(owner: string): Promise<AssignedSurveyTask[]> {
    return (await allJson<AssignedSurveyTask & { ownerUserId?: string }>('assigned_tasks'))
      .filter(t => t.ownerUserId === owner)
      .sort((a, b) => (b.plannedVisitDate || b.createdAt || '').localeCompare(a.plannedVisitDate || a.createdAt || ''))
  },

  async get(owner: string, id: string): Promise<AssignedSurveyTask | null> {
    const t = await getJson<AssignedSurveyTask & { ownerUserId?: string }>('assigned_tasks', id)
    return t && t.ownerUserId === owner ? t : null
  },
}
