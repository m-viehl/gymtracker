// In-memory state plus everything that touches the files (SPEC.md "Storage"). Only talks to Folder; no DOM code.

import type { Folder } from './folder'
import {
  allPaths, BACKUPS_DIR, bundleText, combine, EXERCISES_FILE, fileText, FormatError, isDataFile, monthFile, monthKey, monthOfPath,
  NewerVersionError, parseBundle, parseFile, SESSIONS_DIR, SETTINGS_FILE, TYPES_FILE,
  type Exercise, type FileContent, type GymData, type Session, type SessionType, type Settings,
} from './model'
import { autoEnd, backupName, backupsToDelete, endSession, isBackupName, stamp, summary, type Summary } from './rules'

/** Write `name.new`, delete `name`, rename `name.new` to `name`. Without rename support: overwrite in place and keep `name.new` as a complete copy. */
export async function safeWrite(folder: Folder, path: string, text: string): Promise<void> {
  const tmp = `${path}.new`
  await folder.write(tmp, text)
  // Check the copy before touching the original (some storage silently truncates).
  if ((await folder.read(tmp)) !== text) throw new Error(`Writing ${path} failed (the written copy doesn't match)`)
  await folder.delete(path)
  // From here until the rename, only name.new exists; loading falls back to it.
  if (await folder.rename(tmp, path.slice(path.lastIndexOf('/') + 1))) return
  await folder.write(path, text)
}

/** Data file paths present in the folder (including ones that only exist as `.new`). */
async function presentPaths(folder: Folder): Promise<string[]> {
  const names = [...(await folder.list('')), ...(await folder.list(SESSIONS_DIR)).map((n) => `${SESSIONS_DIR}/${n}`)]
  return [...new Set(names.map((n) => n.replace(/\.new$/, '')).filter(isDataFile))].sort()
}

export async function hasData(folder: Folder): Promise<boolean> {
  return (await presentPaths(folder)).length > 0
}

export async function listBackups(folder: Folder): Promise<string[]> {
  return (await folder.list(BACKUPS_DIR)).filter(isBackupName).sort().reverse()
}

/** Parsed import/restore data, ready to show a summary and replace the current data. */
export interface Incoming {
  data: GymData
  monthOf: Map<string, string>
  summary: Summary
}

/** Validates a bundle (backup or export file). Throws FormatError / NewerVersionError with a readable message. */
export function parseIncoming(text: string): Incoming {
  const { files } = parseBundle(text)
  const { data, monthOf } = combine(files)
  return { data, monthOf, summary: summary(data) }
}

export class Store {
  /** Messages about fallbacks used while loading. Shown once. */
  warnings: string[] = []
  /** The last write error, or null when everything is saved. */
  error: string | null = null
  /** Called when [error] changes. */
  onStatus: () => void = () => {}
  /** Called when the write queue starts or stops working (for a "Saving…" hint). */
  onBusy: (busy: boolean) => void = () => {}

  private dirty = new Set<string>()
  private queue: Promise<void> = Promise.resolve()
  private tasks = 0

  private constructor(public folder: Folder, public data: GymData, private months: Map<string, string>) {}

  private monthOf = (s: Session) => this.months.get(s.id) ?? monthKey(s.start)

  // --- Loading ---

  /**
   * Loads all data files with fallbacks (SPEC.md "Loading"). Throws NewerVersionError if any file is from a newer app version
   * (nothing is written then), or the folder's error if it isn't accessible.
   */
  static async load(folder: Folder, now = new Date()): Promise<Store> {
    const paths = [...new Set([SETTINGS_FILE, EXERCISES_FILE, TYPES_FILE, ...(await presentPaths(folder))])]
    let backups: { name: string; files: Map<string, FileContent> }[] | null = null
    const fromBackup = async (path: string) => {
      if (!backups) {
        backups = []
        for (const name of await listBackups(folder)) {
          try {
            backups.push({ name, files: parseBundle((await folder.read(`${BACKUPS_DIR}/${name}`)) ?? '').files })
          } catch {
            // skip unreadable or newer backups
          }
        }
      }
      for (const b of backups) {
        const c = b.files.get(path)
        if (c) return { content: c, name: b.name }
      }
      return null
    }
    const tryParse = (path: string, text: string | null): FileContent | null => {
      if (text === null) return null
      try {
        return parseFile(path, text)
      } catch (e) {
        if (e instanceof NewerVersionError) throw e
        return null
      }
    }

    // Phase 1: read everything, write nothing.
    const files = new Map<string, FileContent>()
    const recovered: string[] = []
    const broken: { path: string; text: string }[] = []
    const warnings: string[] = []
    for (const path of paths) {
      const main = await folder.read(path)
      let c = tryParse(path, main)
      if (main !== null && c === null) broken.push({ path, text: main })
      if (!c) {
        const fromNew = tryParse(path, await folder.read(`${path}.new`))
        if (fromNew) {
          c = fromNew
          recovered.push(path)
          warnings.push(main === null ? `${path}: finished an interrupted save.` : `${path} was damaged; used ${path}.new instead.`)
        } else if (main !== null) {
          const b = await fromBackup(path)
          if (b) {
            c = b.content
            recovered.push(path)
            warnings.push(`${path} was damaged; restored it from backup ${b.name}. Changes since then are lost.`)
          } else {
            warnings.push(`${path} was damaged and there is no backup of it. Starting it empty.`)
          }
        }
      }
      if (c) files.set(path, c)
    }

    // Phase 2: keep damaged files under a new name, then rewrite the recovered ones.
    for (const b of broken) {
      const name = b.path.replace(/\.json$/, `.broken-${stamp(now)}.json`)
      if (!(await folder.rename(b.path, name.slice(name.lastIndexOf('/') + 1)))) await folder.write(name, b.text)
      warnings.push(`The damaged file was kept as ${name}.`)
    }
    const { data, monthOf } = combine(files)
    const store = new Store(folder, data, monthOf)
    store.warnings = warnings
    for (const p of recovered) store.dirty.add(p)
    for (const b of broken) store.dirty.add(b.path)
    await store.flush()
    return store
  }

  // --- Saving ---

  /** Runs [fn] after everything queued before it. All writes go through here, one at a time (SPEC.md "Files"). */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    if (this.tasks++ === 0) this.onBusy(true)
    const p = this.queue.then(fn)
    this.queue = p.then(() => {}, () => {}).then(() => {
      if (--this.tasks === 0) this.onBusy(false)
    })
    return p
  }

  private markDirty(...paths: string[]) {
    for (const p of paths) this.dirty.add(p)
    void this.enqueue(() => this.writeDirty())
  }

  private async writeDirty() {
    const before = this.error
    try {
      for (const path of [...this.dirty].sort()) {
        // Always the latest state: several quick changes end up as one write.
        await safeWrite(this.folder, path, fileText(path, this.data, this.monthOf))
        this.dirty.delete(path)
      }
      this.error = null
    } catch (e) {
      this.error = `Couldn't save: ${(e as Error).message}`
    }
    if (this.error !== before) this.onStatus()
  }

  /** Waits until all pending writes have been tried; retries failed ones. */
  async flush(): Promise<void> {
    await this.enqueue(() => this.writeDirty())
  }

  /** Like flush, but throws if anything couldn't be saved. */
  async flushOrThrow(): Promise<void> {
    await this.flush()
    if (this.error) throw new Error(this.error)
  }

  get pending(): boolean {
    return this.dirty.size > 0
  }

  // --- Changes (memory first, then written in the background) ---

  setSettings(s: Settings) {
    this.data.settings = s
    this.markDirty(SETTINGS_FILE)
  }

  putExercise(e: Exercise) {
    const i = this.data.exercises.findIndex((x) => x.id === e.id)
    if (i < 0) this.data.exercises.push(e)
    else this.data.exercises[i] = e
    this.markDirty(EXERCISES_FILE)
  }

  putType(t: SessionType) {
    const i = this.data.sessionTypes.findIndex((x) => x.id === t.id)
    if (i < 0) this.data.sessionTypes.push(t)
    else this.data.sessionTypes[i] = t
    this.markDirty(TYPES_FILE)
  }

  /** Only allowed while no session uses the type (checked by the UI). */
  deleteType(id: string) {
    this.data.sessionTypes = this.data.sessionTypes.filter((t) => t.id !== id)
    this.markDirty(TYPES_FILE)
  }

  putSession(s: Session) {
    const i = this.data.sessions.findIndex((x) => x.id === s.id)
    if (i < 0) {
      this.data.sessions.push(s)
      this.months.set(s.id, monthKey(s.start))
    } else this.data.sessions[i] = s
    this.markDirty(monthFile(this.monthOf(s)))
  }

  /**
   * Deletes a session (aborting an open one, or removing a finished one). Takes a snapshot first; throws (and deletes nothing) if that fails.
   * Old backups are rotated afterwards in the background, so the caller only waits for the snapshot and the month file.
   */
  async deleteSession(id: string, now = new Date()) {
    const s = this.data.sessions.find((x) => x.id === id)
    if (!s) return
    await this.snapshot(now, false)
    const path = monthFile(this.monthOf(s))
    this.data.sessions = this.data.sessions.filter((x) => x.id !== id)
    this.months.delete(id)
    this.markDirty(path)
    await this.flushOrThrow()
    void this.enqueue(() => rotateBackups(this.folder, this.data.settings.backupsToKeep)).catch(() => {})
  }

  // --- Sessions ending (with a snapshot in the background) ---

  /** Ends [s] in memory right away. The returned promise (snapshot written) need not be awaited; failures show in [error]. */
  endSession(s: Session, now = new Date()): Promise<void> {
    this.putSession(endSession(s, now))
    return this.snapshotQuietly(now)
  }

  /** Closes a forgotten open session (SPEC.md "Auto-end"). Returns true if one was closed; its snapshot is written in the background. */
  autoEnd(now = new Date()): boolean {
    const s = autoEnd(this.data, now, this.data.settings.autoEndHours)
    if (!s) return false
    this.putSession(s)
    void this.snapshotQuietly(now)
    return true
  }

  private async snapshotQuietly(now: Date) {
    try {
      await this.snapshot(now)
    } catch (e) {
      this.error = `Couldn't write a backup: ${(e as Error).message}`
      this.onStatus()
    }
  }

  // --- Backups ---

  /** Saves everything, then writes a bundle to backups/ and (with [rotate]) deletes the oldest beyond backupsToKeep. Throws on failure. */
  snapshot(now = new Date(), rotate = true): Promise<string> {
    return this.enqueue(async () => {
      await this.writeDirty()
      if (this.error) throw new Error(this.error)
      const name = await writeSnapshot(this.folder, this.data, this.monthOf, now)
      if (rotate) await rotateBackups(this.folder, this.data.settings.backupsToKeep)
      return name
    })
  }

  exportText(now = new Date()): string {
    return bundleText(this.data, this.monthOf, now)
  }

  // --- Replacing all data (import, restore) ---

  /** Takes a snapshot, then replaces all data files with [incoming]. Month files that aren't in it are deleted. */
  async replaceAll(incoming: Incoming, now = new Date()) {
    await this.snapshot(now)
    this.data = incoming.data
    this.months = new Map(incoming.monthOf)
    await this.writeAllTo(this.folder)
  }

  async readBackup(name: string): Promise<Incoming> {
    const text = await this.folder.read(`${BACKUPS_DIR}/${name}`)
    if (text === null) throw new FormatError(`Backup ${name} not found`)
    return parseIncoming(text)
  }

  /** Writes every data file to [folder] and deletes month files there that the current data doesn't have. */
  private async writeAllTo(folder: Folder) {
    await this.flushOrThrow()
    const paths = allPaths(this.data, this.monthOf)
    for (const p of paths) await safeWrite(folder, p, fileText(p, this.data, this.monthOf))
    for (const name of await folder.list(SESSIONS_DIR)) {
      const p = `${SESSIONS_DIR}/${name}`
      const base = p.replace(/\.new$/, '')
      if (monthOfPath(base) && !paths.includes(base)) await folder.delete(p)
    }
  }

  // --- Delete all data ---

  async deleteAll(alsoBackups: boolean, now = new Date()) {
    if (!alsoBackups) await this.snapshot(now)
    this.data = { settings: this.data.settings, exercises: [], sessionTypes: [], sessions: [] }
    this.months.clear()
    await this.writeAllTo(this.folder)
    if (alsoBackups) for (const name of await listBackups(this.folder)) await this.folder.delete(`${BACKUPS_DIR}/${name}`)
  }

  // --- Changing the folder (SPEC.md "Changing the folder") ---

  /** For an empty [target]: writes all data and copies the backups there, then switches to it. */
  async moveTo(target: Folder) {
    await this.writeAllTo(target)
    for (const name of await listBackups(this.folder)) {
      const text = await this.folder.read(`${BACKUPS_DIR}/${name}`)
      if (text !== null) await target.write(`${BACKUPS_DIR}/${name}`, text)
    }
    this.folder = target
  }

  /** For a [target] with data: snapshots its data there, replaces it with ours, then switches to it. */
  async replaceIn(target: Folder, now = new Date()) {
    const theirs = await Store.load(target, now) // refuses newer data
    await theirs.snapshot(now)
    await this.writeAllTo(target)
    this.folder = target
  }

  /** For a [target] with data: snapshots our data in the current folder, then returns a store for [target] (the caller switches to it). */
  async useDataIn(target: Folder, now = new Date()): Promise<Store> {
    await this.snapshot(now)
    return Store.load(target, now)
  }
}

async function writeSnapshot(folder: Folder, data: GymData, monthOf: (s: Session) => string, now: Date): Promise<string> {
  const name = backupName(now, await folder.list(BACKUPS_DIR))
  await folder.write(`${BACKUPS_DIR}/${name}`, bundleText(data, monthOf, now))
  return name
}

async function rotateBackups(folder: Folder, keep: number) {
  for (const old of backupsToDelete(await folder.list(BACKUPS_DIR), keep)) await folder.delete(`${BACKUPS_DIR}/${old}`)
}
