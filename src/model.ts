// Data types and file formats (SPEC.md "File formats"). No DOM code here: tested with Vitest.

export const VERSION = 1

export interface Settings {
  autoEndHours: number
  backupsToKeep: number
}

export interface Exercise {
  id: string
  name: string
  trackWeight: boolean
  trackReps: boolean
  defaultSets: number
  notes: string
  archived: boolean
}

export interface SessionType {
  id: string
  name: string
  exerciseIds: string[]
}

/** Only the metrics that were recorded are present. */
export interface SetEntry {
  weight?: number
  reps?: number
}

export type Verdict = 'keep' | 'increase' | 'decrease'

export interface Entry {
  exerciseId: string
  sets: SetEntry[]
  verdict: Verdict | null
  note: string
  /** false while the exercise is in progress ("Done" not tapped yet). */
  done: boolean
}

export interface Session {
  id: string
  typeId: string | null
  start: string // ISO-8601 UTC
  end: string | null
  lastEdit: string
  endedBy: 'manual' | 'auto' | null
  selected: string[]
  skipped: string[]
  entries: Entry[]
}

export interface GymData {
  settings: Settings
  exercises: Exercise[]
  sessionTypes: SessionType[]
  sessions: Session[]
}

export const DEFAULT_SETTINGS: Settings = { autoEndHours: 3, backupsToKeep: 30 }

export function emptyData(): GymData {
  return { settings: { ...DEFAULT_SETTINGS }, exercises: [], sessionTypes: [], sessions: [] }
}

export function newId(): string {
  return crypto.randomUUID()
}

// --- Paths ---

export const SETTINGS_FILE = 'settings.json'
export const EXERCISES_FILE = 'exercises.json'
export const TYPES_FILE = 'session-types.json'
export const SESSIONS_DIR = 'sessions'
export const BACKUPS_DIR = 'backups'

const MONTH_FILE = /^sessions\/(\d{4}-\d{2})\.json$/

export const monthFile = (month: string) => `${SESSIONS_DIR}/${month}.json`

/** "2026-11" for sessions/2026-11.json, else null. */
export function monthOfPath(path: string): string | null {
  return MONTH_FILE.exec(path)?.[1] ?? null
}

export function isDataFile(path: string): boolean {
  return path === SETTINGS_FILE || path === EXERCISES_FILE || path === TYPES_FILE || monthOfPath(path) !== null
}

/** The month file a session started in, in local time. */
export function monthKey(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// --- Validation ---

export class FormatError extends Error {}
export class NewerVersionError extends Error {}

type Obj = Record<string, unknown>

function obj(v: unknown, at: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new FormatError(`${at}: expected an object`)
  return v as Obj
}
function arr(v: unknown, at: string): unknown[] {
  if (!Array.isArray(v)) throw new FormatError(`${at}: expected a list`)
  return v
}
function str(v: unknown, at: string): string {
  if (typeof v !== 'string') throw new FormatError(`${at}: expected text`)
  return v
}
function num(v: unknown, at: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new FormatError(`${at}: expected a number from ${min} to ${max}`)
  return v
}
function bool(v: unknown, at: string): boolean {
  if (typeof v !== 'boolean') throw new FormatError(`${at}: expected true/false`)
  return v
}
function time(v: unknown, at: string): string {
  const s = str(v, at)
  if (Number.isNaN(Date.parse(s))) throw new FormatError(`${at}: expected a time`)
  return s
}
function strs(v: unknown, at: string): string[] {
  return arr(v, at).map((x, i) => str(x, `${at}[${i}]`))
}
function oneOf<T extends string>(v: unknown, at: string, values: readonly T[]): T {
  if (!values.includes(v as T)) throw new FormatError(`${at}: expected one of ${values.join(', ')}`)
  return v as T
}

/** Checks the version field. Newer files are refused so an old app can't damage them. */
function header(v: unknown, at: string): Obj {
  const o = obj(v, at)
  const version = num(o.version, `${at}.version`, 1, Number.MAX_SAFE_INTEGER)
  if (version > VERSION) throw new NewerVersionError(`${at} was written by a newer app version (${version}); this app knows ${VERSION}`)
  return o
}

function settings(o: Obj): Settings {
  return {
    autoEndHours: o.autoEndHours === undefined ? DEFAULT_SETTINGS.autoEndHours : num(o.autoEndHours, 'autoEndHours', 1, 48),
    backupsToKeep: o.backupsToKeep === undefined ? DEFAULT_SETTINGS.backupsToKeep : num(o.backupsToKeep, 'backupsToKeep', 1, 1000),
  }
}

function exercise(v: unknown, at: string): Exercise {
  const o = obj(v, at)
  return {
    id: str(o.id, `${at}.id`),
    name: str(o.name, `${at}.name`),
    trackWeight: bool(o.trackWeight, `${at}.trackWeight`),
    trackReps: bool(o.trackReps, `${at}.trackReps`),
    defaultSets: num(o.defaultSets, `${at}.defaultSets`, 1, 20),
    notes: o.notes === undefined ? '' : str(o.notes, `${at}.notes`),
    archived: o.archived === undefined ? false : bool(o.archived, `${at}.archived`),
  }
}

function sessionType(v: unknown, at: string): SessionType {
  const o = obj(v, at)
  return { id: str(o.id, `${at}.id`), name: str(o.name, `${at}.name`), exerciseIds: strs(o.exerciseIds, `${at}.exerciseIds`) }
}

function setEntry(v: unknown, at: string): SetEntry {
  const o = obj(v, at)
  const s: SetEntry = {}
  // null was used by the old app for "not tracked"; treat it as missing.
  if (o.weight !== undefined && o.weight !== null) s.weight = num(o.weight, `${at}.weight`, 0, 1000)
  if (o.reps !== undefined && o.reps !== null) s.reps = num(o.reps, `${at}.reps`, 0, 1000)
  return s
}

function entry(v: unknown, at: string): Entry {
  const o = obj(v, at)
  return {
    exerciseId: str(o.exerciseId, `${at}.exerciseId`),
    sets: arr(o.sets, `${at}.sets`).map((x, i) => setEntry(x, `${at}.sets[${i}]`)),
    verdict: o.verdict == null ? null : oneOf(o.verdict, `${at}.verdict`, ['keep', 'increase', 'decrease'] as const),
    note: o.note == null ? '' : str(o.note, `${at}.note`),
    // Older files have no flag; their entries were all finished.
    done: o.done === undefined ? true : bool(o.done, `${at}.done`),
  }
}

function session(v: unknown, at: string): Session {
  const o = obj(v, at)
  const s: Session = {
    id: str(o.id, `${at}.id`),
    typeId: o.typeId == null ? null : str(o.typeId, `${at}.typeId`),
    start: time(o.start, `${at}.start`),
    end: o.end == null ? null : time(o.end, `${at}.end`),
    lastEdit: time(o.lastEdit, `${at}.lastEdit`),
    endedBy: o.endedBy == null ? null : oneOf(o.endedBy, `${at}.endedBy`, ['manual', 'auto'] as const),
    selected: strs(o.selected, `${at}.selected`),
    skipped: o.skipped === undefined ? [] : strs(o.skipped, `${at}.skipped`),
    entries: arr(o.entries, `${at}.entries`).map((x, i) => entry(x, `${at}.entries[${i}]`)),
  }
  for (const e of s.entries) if (!s.selected.includes(e.exerciseId)) s.selected.push(e.exerciseId)
  return s
}

// --- Data files ---

/** The parsed content of one data file. */
export type FileContent =
  | { kind: 'settings'; settings: Settings }
  | { kind: 'exercises'; exercises: Exercise[] }
  | { kind: 'types'; sessionTypes: SessionType[] }
  | { kind: 'month'; month: string; sessions: Session[] }

/** Validates an already parsed JSON value as the data file at [path]. */
export function readContent(path: string, json: unknown): FileContent {
  const o = header(json, path)
  if (path === SETTINGS_FILE) return { kind: 'settings', settings: settings(o) }
  if (path === EXERCISES_FILE) return { kind: 'exercises', exercises: arr(o.exercises, 'exercises').map((x, i) => exercise(x, `exercises[${i}]`)) }
  if (path === TYPES_FILE) return { kind: 'types', sessionTypes: arr(o.sessionTypes, 'sessionTypes').map((x, i) => sessionType(x, `sessionTypes[${i}]`)) }
  const month = monthOfPath(path)
  if (month) return { kind: 'month', month, sessions: arr(o.sessions, 'sessions').map((x, i) => session(x, `sessions[${i}]`)) }
  throw new FormatError(`${path}: not a data file`)
}

export function parseJson(text: string, at: string): unknown {
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new FormatError(`${at}: not valid JSON (${(e as Error).message})`)
  }
}

export function parseFile(path: string, text: string): FileContent {
  return readContent(path, parseJson(text, path))
}

function fileJson(path: string, data: GymData, sessions: Session[]): object {
  if (path === SETTINGS_FILE) return { version: VERSION, ...data.settings }
  if (path === EXERCISES_FILE) return { version: VERSION, exercises: data.exercises }
  if (path === TYPES_FILE) return { version: VERSION, sessionTypes: data.sessionTypes }
  return { version: VERSION, sessions }
}

/** Sessions grouped by the month file they belong to. [monthOf] gives a session's file (sessions keep the file they were loaded from). */
export function sessionsByMonth(data: GymData, monthOf: (s: Session) => string): Map<string, Session[]> {
  const m = new Map<string, Session[]>()
  for (const s of [...data.sessions].sort((a, b) => a.start.localeCompare(b.start))) {
    const k = monthOf(s)
    m.set(k, [...(m.get(k) ?? []), s])
  }
  return m
}

/** The JSON object for one data file. */
export function fileObject(path: string, data: GymData, monthOf: (s: Session) => string): object {
  const month = monthOfPath(path)
  return fileJson(path, data, month ? data.sessions.filter((s) => monthOf(s) === month) : [])
}

export function fileText(path: string, data: GymData, monthOf: (s: Session) => string): string {
  return JSON.stringify(fileObject(path, data, monthOf), null, 2) + '\n'
}

/** All data files for [data]: settings, exercises, session types and one file per month that has sessions. */
export function allPaths(data: GymData, monthOf: (s: Session) => string): string[] {
  return [SETTINGS_FILE, EXERCISES_FILE, TYPES_FILE, ...[...sessionsByMonth(data, monthOf).keys()].map(monthFile)]
}

// --- Combining files ---

/** Builds GymData from data files. Sessions with the same id in several files: the most recently edited one wins. */
export function combine(files: Map<string, FileContent>): { data: GymData; monthOf: Map<string, string> } {
  const data = emptyData()
  const monthOf = new Map<string, string>()
  const byId = new Map<string, Session>()
  for (const c of files.values()) {
    if (c.kind === 'settings') data.settings = c.settings
    else if (c.kind === 'exercises') data.exercises = c.exercises
    else if (c.kind === 'types') data.sessionTypes = c.sessionTypes
    else
      for (const s of c.sessions) {
        const prev = byId.get(s.id)
        if (prev && prev.lastEdit >= s.lastEdit) continue
        byId.set(s.id, s)
        monthOf.set(s.id, c.month)
      }
  }
  data.sessions = [...byId.values()].sort((a, b) => a.start.localeCompare(b.start))
  return { data, monthOf }
}

// --- Bundle (backups, export, import) ---

export interface Bundle {
  created: string
  files: Map<string, FileContent>
}

export function bundleText(data: GymData, monthOf: (s: Session) => string, now: Date): string {
  const files: Record<string, object> = {}
  for (const p of allPaths(data, monthOf)) files[p] = fileObject(p, data, monthOf)
  return JSON.stringify({ kind: 'gymtracker-bundle', version: VERSION, created: now.toISOString(), files }, null, 1) + '\n'
}

/** Parses and fully validates a bundle. Throws FormatError / NewerVersionError. */
export function parseBundle(text: string): Bundle {
  const o = header(parseJson(text, 'bundle'), 'bundle')
  if (o.kind !== 'gymtracker-bundle') throw new FormatError('Not a Gym Tracker backup/export file')
  const filesObj = obj(o.files, 'files')
  const files = new Map<string, FileContent>()
  for (const [path, json] of Object.entries(filesObj)) {
    if (!isDataFile(path)) continue
    files.set(path, readContent(path, json))
  }
  return { created: o.created == null ? '' : time(o.created, 'created'), files }
}
