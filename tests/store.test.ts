import { beforeEach, describe, expect, it } from 'vitest'
import { MemoryFolder } from '../src/folder'
import { NewerVersionError } from '../src/model'
import { startSession } from '../src/rules'
import { hasData, listBackups, parseIncoming, safeWrite, Store } from '../src/store'
import { ex, session } from './fixtures'

const now = new Date('2026-11-24T18:00:00Z')
let folder: MemoryFolder

beforeEach(() => {
  folder = new MemoryFolder('test')
})

/** A store with two exercises, a type and two finished sessions in different months, all saved. */
async function filled(f = folder) {
  const s = await Store.load(f, now)
  s.putExercise(ex('e1'))
  s.putExercise(ex('e2'))
  s.putType({ id: 't1', name: 'Push', exerciseIds: ['e1', 'e2'] })
  s.putSession(session('s1', '2026-10-10T10:00:00Z', { selected: ['e1'], entries: [{ exerciseId: 'e1', sets: [{ weight: 40, reps: 10 }], verdict: null, note: '', done: true }] }))
  s.putSession(session('s2', '2026-11-10T10:00:00Z'))
  await s.flushOrThrow()
  return s
}

const json = (f: MemoryFolder, p: string) => JSON.parse(f.files.get(p)!)

describe('saving', () => {
  it('starts empty in an empty folder without writing anything', async () => {
    const s = await Store.load(folder, now)
    expect(s.data.exercises).toEqual([])
    expect(folder.files.size).toBe(0)
  })

  it('writes each part to its own file and sessions per month', async () => {
    await filled()
    expect([...folder.files.keys()].sort()).toEqual(['exercises.json', 'session-types.json', 'sessions/2026-10.json', 'sessions/2026-11.json'])
    expect(json(folder, 'sessions/2026-10.json').sessions.map((x: { id: string }) => x.id)).toEqual(['s1'])
  })

  it('only rewrites the changed file', async () => {
    const s = await filled()
    folder.files.set('sessions/2026-10.json', 'untouched')
    s.putSession({ ...s.data.sessions[1], selected: ['e2'] })
    await s.flushOrThrow()
    expect(folder.files.get('sessions/2026-10.json')).toBe('untouched')
    expect(json(folder, 'sessions/2026-11.json').sessions[0].selected).toEqual(['e2'])
  })

  it('loads what it saved', async () => {
    const s = await filled()
    expect((await Store.load(folder, now)).data).toEqual(s.data)
  })

  it('keeps .new as a full copy when the folder cannot rename', async () => {
    folder.faults.noRename = true
    await safeWrite(folder, 'exercises.json', 'A')
    await safeWrite(folder, 'exercises.json', 'B')
    expect(folder.files.get('exercises.json')).toBe('B')
    expect(folder.files.get('exercises.json.new')).toBe('B')
  })

  it('reports write errors, keeps the change in memory and retries', async () => {
    const s = await filled()
    folder.faults.failWrite = /exercises/
    s.putExercise(ex('e3'))
    await s.flush()
    expect(s.error).toMatch(/Couldn't save/)
    expect(s.pending).toBe(true)
    expect(json(folder, 'exercises.json').exercises).toHaveLength(2) // old file intact
    folder.faults.failWrite = undefined
    await s.flush()
    expect(s.error).toBeNull()
    expect(json(folder, 'exercises.json').exercises).toHaveLength(3)
  })

  it('keeps a session in the month file it was loaded from', async () => {
    // e.g. written in another time zone: the 1st 00:30 UTC+3 is still the previous month in Berlin
    await filled()
    folder.files.set('sessions/2026-12.json', JSON.stringify({ version: 1, sessions: [session('s3', '2026-11-30T21:30:00Z')] }))
    const s = await Store.load(folder, now)
    s.putSession({ ...s.data.sessions.find((x) => x.id === 's3')!, selected: ['e1'] })
    await s.flushOrThrow()
    expect(json(folder, 'sessions/2026-12.json').sessions[0].selected).toEqual(['e1'])
    expect(json(folder, 'sessions/2026-11.json').sessions.map((x: { id: string }) => x.id)).toEqual(['s2'])
  })
})

describe('loading fallbacks', () => {
  it('finishes an interrupted save from .new', async () => {
    await filled()
    folder.files.set('exercises.json.new', folder.files.get('exercises.json')!)
    folder.files.delete('exercises.json')
    const s = await Store.load(folder, now)
    expect(s.data.exercises).toHaveLength(2)
    expect(s.warnings.join()).toMatch(/interrupted/)
    expect(folder.files.has('exercises.json')).toBe(true)
  })

  it('ignores a half-written .new when the main file is fine', async () => {
    await filled()
    folder.files.set('exercises.json.new', '{"vers')
    const s = await Store.load(folder, now)
    expect(s.data.exercises).toHaveLength(2)
    expect(s.warnings).toEqual([])
  })

  it('restores a damaged file from the newest backup and keeps the damaged one', async () => {
    const s = await filled()
    await s.snapshot(now)
    s.putExercise(ex('e3'))
    await s.flushOrThrow()
    folder.files.set('exercises.json', '{"broken')
    const t = await Store.load(folder, new Date('2026-11-25T08:00:00Z'))
    expect(t.data.exercises.map((e) => e.id)).toEqual(['e1', 'e2'])
    expect(t.warnings.join()).toMatch(/restored it from backup gym-20261124-180000.json/)
    expect(folder.files.get('exercises.broken-20261125-080000.json')).toBe('{"broken')
    expect(json(folder, 'exercises.json').exercises).toHaveLength(2)
    expect(t.data.sessions).toHaveLength(2) // other files unaffected
  })

  it('starts a damaged file empty when there is no backup, but keeps the damaged copy', async () => {
    await filled()
    folder.files.set('sessions/2026-10.json', 'garbage')
    const t = await Store.load(folder, now)
    expect(t.data.sessions.map((x) => x.id)).toEqual(['s2'])
    expect(t.warnings.join()).toMatch(/no backup/)
    expect(folder.files.get('sessions/2026-10.broken-20261124-180000.json')).toBe('garbage')
  })

  it('refuses to load or write anything if a file is newer', async () => {
    await filled()
    folder.files.set('session-types.json', '{"version":2,"sessionTypes":[]}')
    folder.files.set('exercises.json', 'broken too')
    const before = new Map(folder.files)
    await expect(Store.load(folder, now)).rejects.toThrow(NewerVersionError)
    expect(folder.files).toEqual(before)
  })

  it('fails when the folder is gone', async () => {
    folder.faults.gone = true
    await expect(Store.load(folder, now)).rejects.toThrow(/not accessible/)
  })
})

describe('backups', () => {
  it('snapshots when a session ends and keeps only the newest', async () => {
    const s = await filled()
    s.setSettings({ ...s.data.settings, backupsToKeep: 2 })
    const open = startSession(s.data.sessionTypes[0], s.data, now)
    s.putSession(open)
    for (let i = 0; i < 3; i++) await s.endSession(s.data.sessions.find((x) => x.id === open.id)!, new Date(now.getTime() + i * 60_000))
    expect(await listBackups(folder)).toEqual(['gym-20261124-180200.json', 'gym-20261124-180100.json'])
    const restored = parseIncoming(folder.files.get('backups/gym-20261124-180200.json')!)
    expect(restored.data).toEqual(s.data)
  })

  it('auto-ends a forgotten session with a snapshot', async () => {
    const s = await filled()
    s.putSession(session('open', '2026-11-24T10:00:00Z', { end: null, endedBy: null }))
    expect(s.autoEnd(new Date('2026-11-24T12:00:00Z'))).toBe(false)
    expect(s.autoEnd(new Date('2026-11-24T14:00:00Z'))).toBe(true)
    expect(s.data.sessions.find((x) => x.id === 'open')).toMatchObject({ end: '2026-11-24T10:00:00Z', endedBy: 'auto' })
    await s.flush() // the snapshot is written in the background
    expect(await listBackups(folder)).toHaveLength(1)
  })

  it('ends a session in memory at once and writes its snapshot in the background', async () => {
    const s = await filled()
    const busy: boolean[] = []
    s.onBusy = (b) => busy.push(b)
    const open = startSession(s.data.sessionTypes[0], s.data, now)
    s.putSession(open)
    const written = s.endSession(open, now)
    expect(s.data.sessions.find((x) => x.id === open.id)?.end).not.toBeNull()
    expect(await listBackups(folder)).toEqual([])
    await written
    expect(await listBackups(folder)).toHaveLength(1)
    expect(json(folder, 'sessions/2026-11.json').sessions.find((x: { id: string }) => x.id === open.id).endedBy).toBe('manual')
    expect(busy).toEqual([true, false])
  })

  it('reports a failed background snapshot', async () => {
    const s = await filled()
    const open = startSession(s.data.sessionTypes[0], s.data, now)
    s.putSession(open)
    folder.faults.failWrite = /backups/
    await s.endSession(open, now)
    expect(s.error).toMatch(/backup/)
    expect(json(folder, 'sessions/2026-11.json').sessions.find((x: { id: string }) => x.id === open.id).end).not.toBeNull()
  })

  it('rotates old backups after deleting a session', async () => {
    const s = await filled()
    s.setSettings({ ...s.data.settings, backupsToKeep: 1 })
    await s.snapshot(new Date(now.getTime() - 60_000))
    await s.deleteSession('s1', now)
    await s.flush()
    expect(await listBackups(folder)).toEqual(['gym-20261124-180000.json'])
  })
})

describe('import, restore, delete', () => {
  it('imports after a snapshot and removes month files not in the import', async () => {
    const s = await filled()
    const other = new MemoryFolder('other')
    const o = await Store.load(other, now)
    o.putExercise(ex('x'))
    o.putSession(session('sx', '2026-11-01T10:00:00Z'))
    await o.flushOrThrow()
    const incoming = parseIncoming(o.exportText(now))
    expect(incoming.summary).toMatchObject({ exercises: 1, sessions: 1 })
    await s.replaceAll(incoming, now)
    expect((await Store.load(folder, now)).data.exercises.map((e) => e.id)).toEqual(['x'])
    expect(folder.files.has('sessions/2026-10.json')).toBe(false)
    expect(parseIncoming(folder.files.get('backups/gym-20261124-180000.json')!).data.exercises).toHaveLength(2)
  })

  it('rejects an invalid import without touching anything', () => {
    expect(() => parseIncoming('{"kind":"gymtracker-bundle","version":1,"files":{"exercises.json":{"version":1,"exercises":[{}]}}}')).toThrow(/exercises\[0\]/)
  })

  it('restores a backup', async () => {
    const s = await filled()
    const name = await s.snapshot(now)
    s.putExercise(ex('e3'))
    await s.replaceAll(await s.readBackup(name), new Date('2026-11-24T19:00:00Z'))
    expect(s.data.exercises).toHaveLength(2)
    expect(await listBackups(folder)).toHaveLength(2)
  })

  it('deletes all data but keeps backups and a final snapshot', async () => {
    const s = await filled()
    await s.deleteAll(false, now)
    expect(s.data.exercises).toEqual([])
    expect([...folder.files.keys()].filter((p) => p.startsWith('sessions/'))).toEqual([])
    expect(await listBackups(folder)).toHaveLength(1)
    expect((await Store.load(folder, now)).data.sessions).toEqual([])
  })

  it('deletes one session after a snapshot', async () => {
    const s = await filled()
    await s.deleteSession('s1', now)
    expect(s.data.sessions.map((x) => x.id)).toEqual(['s2'])
    expect(json(folder, 'sessions/2026-10.json').sessions).toEqual([])
    expect(json(folder, 'sessions/2026-11.json').sessions).toHaveLength(1)
    expect((await Store.load(folder, now)).data.sessions.map((x) => x.id)).toEqual(['s2'])
    const [backup] = await listBackups(folder)
    expect(parseIncoming(folder.files.get(`backups/${backup}`)!).data.sessions).toHaveLength(2)
  })

  it('aborts the open session', async () => {
    const s = await filled()
    const open = startSession(s.data.sessionTypes[0], s.data, now)
    s.putSession(open)
    await s.deleteSession(open.id, now)
    expect((await Store.load(folder, now)).data.sessions.map((x) => x.id)).toEqual(['s1', 's2'])
  })

  it('deletes nothing if the snapshot fails', async () => {
    const s = await filled()
    folder.faults.failWrite = /backups/
    await expect(s.deleteSession('s1', now)).rejects.toThrow()
    expect(s.data.sessions).toHaveLength(2)
    expect(json(folder, 'sessions/2026-10.json').sessions).toHaveLength(1)
  })

  it('deletes backups too when asked', async () => {
    const s = await filled()
    await s.snapshot(now)
    await s.deleteAll(true, now)
    expect(await listBackups(folder)).toEqual([])
  })
})

describe('changing folders', () => {
  it('moves data and backups to an empty folder', async () => {
    const s = await filled()
    await s.snapshot(now)
    const target = new MemoryFolder('new')
    expect(await hasData(target)).toBe(false)
    await s.moveTo(target)
    expect(s.folder).toBe(target)
    expect((await Store.load(target, now)).data).toEqual(s.data)
    expect(await listBackups(target)).toEqual(await listBackups(folder))
    s.putExercise(ex('e9'))
    await s.flushOrThrow()
    expect(json(target, 'exercises.json').exercises).toHaveLength(3)
    expect(json(folder, 'exercises.json').exercises).toHaveLength(2) // old folder untouched
  })

  it('uses the data in a folder after snapshotting the current data in the old one', async () => {
    const s = await filled()
    const target = new MemoryFolder('new')
    const t = await Store.load(target, now)
    t.putExercise(ex('theirs'))
    await t.flushOrThrow()
    expect(await hasData(target)).toBe(true)
    const next = await s.useDataIn(target, now)
    expect(next.data.exercises.map((e) => e.id)).toEqual(['theirs'])
    expect(await listBackups(folder)).toHaveLength(1)
  })

  it('replaces the data in a folder after snapshotting it there', async () => {
    const s = await filled()
    const target = new MemoryFolder('new')
    const t = await Store.load(target, now)
    t.putExercise(ex('theirs'))
    t.putSession(session('old', '2025-01-01T10:00:00Z'))
    await t.flushOrThrow()
    await s.replaceIn(target, now)
    expect((await Store.load(target, now)).data).toEqual(s.data)
    expect(target.files.has('sessions/2025-01.json')).toBe(false)
    const [b] = await listBackups(target)
    expect(parseIncoming(target.files.get(`backups/${b}`)!).data.exercises.map((e) => e.id)).toEqual(['theirs'])
  })
})
