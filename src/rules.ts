// Pure rules on top of the model. No DOM code here: tested with Vitest.

import { newId, type Entry, type Exercise, type GymData, type Session, type SessionType, type SetEntry } from './model'

// --- Number steps ---

export const WEIGHT_MIN = 12.5
export const WEIGHT_MAX = 300
export const WEIGHT_STEP = 2.5
export const REPS_MAX = 50
export const DEFAULT_REPS = 10

/** The next value on the 2.5 grid above ([dir] = 1) or below (-1) [w], staying in range. Off-grid values snap to the grid. */
export function stepWeight(w: number, dir: 1 | -1): number {
  const k = dir > 0 ? Math.floor(w / WEIGHT_STEP + 1e-9) + 1 : Math.ceil(w / WEIGHT_STEP - 1e-9) - 1
  return Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, k * WEIGHT_STEP))
}

export function stepReps(r: number, dir: number): number {
  return Math.min(REPS_MAX, Math.max(0, Math.round(r) + dir))
}

export function formatWeight(w: number): string {
  return Number.isInteger(w) ? String(w) : w.toFixed(1)
}

// --- Display (follows the exercise's current metric config, SPEC.md "Changing an exercise's metrics") ---

/** "42.5 kg × 10" for one set; hides metrics the exercise doesn't track now and shows "–" for tracked but missing ones. */
export function formatSet(ex: Exercise | undefined, s: SetEntry): string {
  const w = !ex || ex.trackWeight
  const r = !ex || ex.trackReps
  const parts: string[] = []
  if (w) parts.push(s.weight === undefined ? '–\u00a0kg' : `${formatWeight(s.weight)}\u00a0kg`)
  if (r) parts.push(s.reps === undefined ? '–' : String(s.reps))
  return parts.join('\u00a0×\u00a0') // no-break spaces: a set never wraps across lines
}

/** Sets separated by a spaced pipe, so "20 kg × 8 | 21 kg × 10" can't be misread as "8,21 kg". */
export function formatSets(ex: Exercise | undefined, sets: SetEntry[]): string {
  if (ex && !ex.trackWeight && !ex.trackReps) return sets.length === 1 ? '1 set' : `${sets.length} sets`
  return sets.map((s) => formatSet(ex, s)).join('\u2002|\u2002')
}

// --- Lookups ---

export const exerciseById = (d: GymData, id: string) => d.exercises.find((e) => e.id === id)
export const typeById = (d: GymData, id: string | null) => d.sessionTypes.find((t) => t.id === id)
export const entryOf = (s: Session, exerciseId: string) => s.entries.find((e) => e.exerciseId === exerciseId)
export const openSession = (d: GymData) => d.sessions.find((s) => s.end === null)

/** The most recent entry for [exerciseId] in a session other than [excludeSessionId], with its session. */
export function previousEntry(d: GymData, exerciseId: string, excludeSessionId: string | null): { session: Session; entry: Entry } | null {
  const sorted = d.sessions.filter((s) => s.id !== excludeSessionId).sort((a, b) => b.start.localeCompare(a.start))
  for (const s of sorted) {
    const e = entryOf(s, exerciseId)
    if (e) return { session: s, entry: e }
  }
  return null
}

// --- Logging ---

/** A set with exactly the tracked metrics, taking values from [from] and defaults where they're missing. */
function trackedSet(ex: Exercise, from: SetEntry | undefined): SetEntry {
  const s: SetEntry = {}
  if (ex.trackWeight) s.weight = from?.weight ?? WEIGHT_MIN
  if (ex.trackReps) s.reps = from?.reps ?? DEFAULT_REPS
  return s
}

/** The suggested values for set [i]: the previous entry's set [i], or its last set, or defaults. */
export function suggestedSet(ex: Exercise, previous: Entry | undefined, i: number): SetEntry {
  const prev = previous?.sets ?? []
  return trackedSet(ex, prev[i] ?? prev[prev.length - 1])
}

/** Starting values for a new entry. The set count is the exercise default, or the previous count if that was larger. */
export function prefill(ex: Exercise, previous: Entry | undefined): SetEntry[] {
  const count = Math.max(ex.defaultSets, previous?.sets.length ?? 0)
  return Array.from({ length: count }, (_, i) => suggestedSet(ex, previous, i))
}

/** A new set appended after [sets]: a copy of the last one. */
export function addSet(ex: Exercise, sets: SetEntry[]): SetEntry[] {
  return [...sets, trackedSet(ex, sets[sets.length - 1])]
}

/** Number of selected exercises marked done. */
export const doneCount = (s: Session) => s.selected.filter((id) => entryOf(s, id)?.done).length

// --- Selection ---

export function startSession(type: SessionType, d: GymData, now: Date): Session {
  const t = now.toISOString()
  return {
    id: newId(),
    typeId: type.id,
    start: t,
    end: null,
    lastEdit: t,
    endedBy: null,
    selected: type.exerciseIds.filter((id) => exerciseById(d, id)?.archived === false),
    skipped: [],
    entries: [],
  }
}

/** Removes [exerciseId] from the selection and discards its entry. Callers confirm first if it has one. */
export function skip(s: Session, exerciseId: string, now: Date): Session {
  return {
    ...s,
    selected: s.selected.filter((id) => id !== exerciseId),
    skipped: s.skipped.includes(exerciseId) ? s.skipped : [...s.skipped, exerciseId],
    entries: s.entries.filter((e) => e.exerciseId !== exerciseId),
    lastEdit: now.toISOString(),
  }
}

/**
 * Puts a skipped exercise back, or adds any exercise to the selection. An exercise of the session type ([order]) goes back to its place:
 * right after the last selected exercise that comes before it in the type. Others go to the end.
 */
export function select(s: Session, exerciseId: string, now: Date, order: string[] = []): Session {
  if (s.selected.includes(exerciseId)) return s
  const selected = [...s.selected]
  const pos = order.indexOf(exerciseId)
  if (pos < 0) selected.push(exerciseId)
  else {
    let at = 0
    selected.forEach((id, i) => {
      const k = order.indexOf(id)
      if (k >= 0 && k < pos) at = i + 1
    })
    selected.splice(at, 0, exerciseId)
  }
  return { ...s, selected, skipped: s.skipped.filter((id) => id !== exerciseId), lastEdit: now.toISOString() }
}

export function setEntry(s: Session, e: Entry, now: Date): Session {
  return {
    ...s,
    entries: [...s.entries.filter((x) => x.exerciseId !== e.exerciseId), e],
    selected: s.selected.includes(e.exerciseId) ? s.selected : [...s.selected, e.exerciseId],
    lastEdit: now.toISOString(),
  }
}

// --- Session timing ---

export function endSession(s: Session, now: Date): Session {
  const t = now.toISOString()
  return { ...s, end: t, lastEdit: t, endedBy: 'manual' }
}

/** The open session closed (end = last edit) if its last edit is more than [hours] ago, else null. */
export function autoEnd(d: GymData, now: Date, hours: number): Session | null {
  const open = openSession(d)
  if (!open) return null
  if (now.getTime() - Date.parse(open.lastEdit) <= hours * 3600_000) return null
  return { ...open, end: open.lastEdit, endedBy: 'auto' }
}

// --- Backups ---

const BACKUP_NAME = /^gym-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/

export const isBackupName = (name: string) => BACKUP_NAME.test(name)

/** "20261124-191000" in UTC. */
export function stamp(t: Date): string {
  return t.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
}

/** A backup name for [now] (UTC, so sorting by name sorts by time) that isn't in [existing]. */
export function backupName(now: Date, existing: Iterable<string>): string {
  const taken = new Set(existing)
  for (let t = now.getTime(); ; t += 1000) {
    const name = `gym-${stamp(new Date(t))}.json`
    if (!taken.has(name)) return name
  }
}

export function backupTime(name: string): Date | null {
  const m = BACKUP_NAME.exec(name)
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null
}

/** Backups to delete so that only the newest [keep] remain. Ignores files that aren't backups. */
export function backupsToDelete(names: string[], keep: number): string[] {
  return names.filter(isBackupName).sort().reverse().slice(Math.max(1, keep))
}

// --- Progress ---

/** One plot point per session: averages over the sets that have the value; null if the metric isn't tracked now or wasn't recorded. */
export interface ProgressPoint {
  session: Session
  entry: Entry
  avgWeight: number | null
  avgReps: number | null
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export function progress(d: GymData, ex: Exercise): ProgressPoint[] {
  const points: ProgressPoint[] = []
  for (const s of [...d.sessions].sort((a, b) => a.start.localeCompare(b.start))) {
    const e = entryOf(s, ex.id)
    if (!e) continue
    const avgWeight = ex.trackWeight ? avg(e.sets.flatMap((x) => (x.weight === undefined ? [] : [x.weight]))) : null
    const avgReps = ex.trackReps ? avg(e.sets.flatMap((x) => (x.reps === undefined ? [] : [x.reps]))) : null
    points.push({ session: s, entry: e, avgWeight, avgReps })
  }
  return points
}

export interface Summary {
  exercises: number
  sessions: number
  first: string | null
  last: string | null
}

export function summary(d: GymData): Summary {
  const starts = d.sessions.map((s) => s.start).sort()
  return { exercises: d.exercises.length, sessions: d.sessions.length, first: starts[0] ?? null, last: starts[starts.length - 1] ?? null }
}

// --- Session type colors ---

export const TYPE_COLOR_COUNT = 8

/** FNV-1a: a small, stable string hash. */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return h >>> 0
}

/**
 * A palette index (0..7) per session type, derived from the data only (no setting).
 * Each type prefers the slot its id hashes to; collisions move on to the next free slot. Types are handled in the order they were
 * first used, so a newly added type never takes the color of an existing one. Distinct for up to 8 types.
 */
export function typeColors(d: GymData): Map<string, number> {
  const firstUse = new Map<string, string>()
  for (const s of d.sessions) if (s.typeId && !(firstUse.get(s.typeId)! <= s.start)) firstUse.set(s.typeId, s.start)
  const order = [...d.sessionTypes].sort((a, b) =>
    (firstUse.get(a.id) ?? '￿').localeCompare(firstUse.get(b.id) ?? '￿') || a.id.localeCompare(b.id))
  const used = new Set<number>()
  const out = new Map<string, number>()
  for (const t of order) {
    let i = hash(t.id) % TYPE_COLOR_COUNT
    for (let k = 0; k < TYPE_COLOR_COUNT && used.has(i); k++) i = (i + 1) % TYPE_COLOR_COUNT
    used.add(i)
    out.set(t.id, i)
  }
  return out
}

/** "2026-11-24": the local calendar day of an ISO time. */
export function localDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
