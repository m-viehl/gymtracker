import { describe, expect, it } from 'vitest'
import { emptyData } from '../src/model'
import {
  addSet, autoEnd, backupName, backupsToDelete, backupTime, formatSets, doneCount, prefill, previousEntry, progress, select, setEntry,
  localDay, skip, startSession, stepReps, stepWeight, typeColors,
} from '../src/rules'
import { ex, session } from './fixtures'

const now = new Date('2026-11-24T18:00:00Z')

describe('steps', () => {
  it('moves weight on the 2.5 grid within range', () => {
    expect(stepWeight(12.5, -1)).toBe(12.5)
    expect(stepWeight(12.5, 1)).toBe(15)
    expect(stepWeight(41, 1)).toBe(42.5)
    expect(stepWeight(41, -1)).toBe(40)
    expect(stepWeight(300, 1)).toBe(300)
    expect(stepReps(0, -1)).toBe(0)
    expect(stepReps(50, 1)).toBe(50)
  })
})

describe('prefill', () => {
  it('uses defaults without a previous entry', () => {
    expect(prefill(ex('e', { defaultSets: 2 }), undefined)).toEqual([{ weight: 12.5, reps: 10 }, { weight: 12.5, reps: 10 }])
  })

  it('copies the previous entry set by set and repeats its last set', () => {
    const prev = { exerciseId: 'e', sets: [{ weight: 40, reps: 10 }, { weight: 42.5, reps: 8 }], verdict: null, note: '', done: true }
    expect(prefill(ex('e'), prev)).toEqual([{ weight: 40, reps: 10 }, { weight: 42.5, reps: 8 }, { weight: 42.5, reps: 8 }])
    expect(prefill(ex('e', { defaultSets: 1 }), prev)).toHaveLength(2)
  })

  it('follows the current metric config', () => {
    const prev = { exerciseId: 'e', sets: [{ weight: 40 }], verdict: null, note: '', done: true }
    expect(prefill(ex('e', { defaultSets: 1 }), prev)).toEqual([{ weight: 40, reps: 10 }]) // reps added later: default
    expect(prefill(ex('e', { defaultSets: 1, trackWeight: false }), prev)).toEqual([{ reps: 10 }]) // weight turned off
  })

  it('adds a set as a copy of the last', () => {
    expect(addSet(ex('e'), [{ weight: 50, reps: 5 }])).toEqual([{ weight: 50, reps: 5 }, { weight: 50, reps: 5 }])
  })
})

describe('display', () => {
  it('hides metrics turned off and shows – for missing ones', () => {
    const sets = [{ weight: 40, reps: 10 }, { weight: 42.5 }]
    const plain = (x: string) => x.replace(/[\u00a0\u2002]/g, ' ')
    expect(plain(formatSets(ex('e'), sets))).toBe('40 kg × 10 | 42.5 kg × –')
    expect(plain(formatSets(ex('e', { trackReps: false }), sets))).toBe('40 kg | 42.5 kg')
    expect(formatSets(ex('e', { trackReps: false, trackWeight: false }), sets)).toBe('2 sets')
    expect(prefill(ex('e', { trackReps: false, trackWeight: false, defaultSets: 2 }), undefined)).toEqual([{}, {}])
  })

  it('plots only values that exist and are tracked', () => {
    const d = emptyData()
    d.sessions = [
      session('a', '2026-11-01T10:00:00Z', { entries: [{ exerciseId: 'e', sets: [{ weight: 40 }, { weight: 50 }], verdict: null, note: '', done: true }] }),
      session('b', '2026-11-08T10:00:00Z', { entries: [{ exerciseId: 'e', sets: [{ weight: 50, reps: 10 }, { weight: 50, reps: 7 }], verdict: null, note: '', done: true }] }),
    ]
    expect(progress(d, ex('e')).map((p) => [p.avgWeight, p.avgReps])).toEqual([[45, null], [50, 8.5]])
    expect(progress(d, ex('e', { trackWeight: false })).map((p) => [p.avgWeight, p.avgReps])).toEqual([[null, null], [null, 8.5]])
  })
})

describe('sessions', () => {
  const d = emptyData()
  d.exercises = [ex('a'), ex('b'), ex('c', { archived: true })]
  const type = { id: 't', name: 'T', exerciseIds: ['a', 'b', 'c'] }

  it('starts with the non-archived exercises of the type', () => {
    expect(startSession(type, d, now).selected).toEqual(['a', 'b'])
  })

  it('skips (dropping the entry) and puts back', () => {
    let s = startSession(type, d, now)
    s = setEntry(s, { exerciseId: 'a', sets: [{ weight: 20, reps: 5 }], verdict: null, note: '', done: true }, now)
    s = skip(s, 'a', now)
    expect(s.selected).toEqual(['b'])
    expect(s.skipped).toEqual(['a'])
    expect(s.entries).toEqual([])
    s = select(s, 'a', now)
    expect(s.selected).toEqual(['b', 'a']) // without the type's order: at the end
    expect(s.skipped).toEqual([])
  })

  it('puts a skipped exercise back at its place in the type', () => {
    const order = ['a', 'b', 'c', 'd']
    let s = startSession({ ...type, exerciseIds: order }, { ...d, exercises: order.map((id) => ex(id)) }, now)
    s = select(s, 'x', now, order) // not in the type: end
    s = skip(skip(s, 'a', now), 'c', now)
    expect(s.selected).toEqual(['b', 'd', 'x'])
    s = select(s, 'c', now, order)
    expect(s.selected).toEqual(['b', 'c', 'd', 'x'])
    s = select(s, 'a', now, order)
    expect(s.selected).toEqual(['a', 'b', 'c', 'd', 'x'])
  })

  it('counts only exercises marked done', () => {
    let s = startSession({ ...type, exerciseIds: ['a', 'b'] }, d, now)
    s = setEntry(s, { exerciseId: 'a', sets: [], verdict: null, note: '', done: false }, now)
    expect(doneCount(s)).toBe(0)
    s = setEntry(s, { exerciseId: 'b', sets: [], verdict: null, note: '', done: true }, now)
    expect(doneCount(s)).toBe(1)
  })

  it('finds the previous entry in another session', () => {
    const dd = emptyData()
    const e = (w: number) => ({ exerciseId: 'a', sets: [{ weight: w }], verdict: null, note: '', done: true })
    dd.sessions = [session('old', '2026-11-01T10:00:00Z', { entries: [e(1)] }), session('mid', '2026-11-05T10:00:00Z', { entries: [e(2)] }), session('cur', '2026-11-09T10:00:00Z', { entries: [e(3)] })]
    expect(previousEntry(dd, 'a', 'cur')?.session.id).toBe('mid')
  })

  it('auto-ends after the configured hours at the last edit time', () => {
    const dd = emptyData()
    dd.sessions = [session('s', '2026-11-24T10:00:00Z', { end: null, endedBy: null, lastEdit: '2026-11-24T11:00:00Z' })]
    expect(autoEnd(dd, new Date('2026-11-24T13:59:00Z'), 3)).toBeNull()
    expect(autoEnd(dd, new Date('2026-11-24T14:01:00Z'), 3)).toMatchObject({ end: '2026-11-24T11:00:00Z', endedBy: 'auto' })
  })
})

describe('backups', () => {
  it('names backups by UTC time and avoids clashes', () => {
    expect(backupName(now, [])).toBe('gym-20261124-180000.json')
    expect(backupName(now, ['gym-20261124-180000.json'])).toBe('gym-20261124-180001.json')
    expect(backupTime('gym-20261124-180000.json')).toEqual(now)
  })

  it('deletes the oldest beyond the limit and ignores other files', () => {
    const names = ['gym-20261101-000000.json', 'gym-20261103-000000.json', 'gym-20261102-000000.json', 'notes.txt']
    expect(backupsToDelete(names, 2)).toEqual(['gym-20261101-000000.json'])
  })
})

describe('type colors', () => {
  const types = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `type-${i}`, name: `T${i}`, exerciseIds: [] }))

  it('gives up to 8 types distinct, stable colors', () => {
    const d = emptyData()
    d.sessionTypes = types(8)
    const c = typeColors(d)
    expect(new Set(c.values()).size).toBe(8)
    expect(typeColors(d)).toEqual(c)
  })

  it('never changes the color of a used type when a new type is added', () => {
    const d = emptyData()
    d.sessionTypes = types(3)
    d.sessions = d.sessionTypes.map((t, i) => session(`s${i}`, `2026-11-0${i + 1}T10:00:00Z`, { typeId: t.id }))
    const before = typeColors(d)
    for (let i = 0; i < 20; i++) {
      d.sessionTypes = [...types(3), { id: `new-${i}`, name: 'new', exerciseIds: [] }]
      const after = typeColors(d)
      for (const t of types(3)) expect(after.get(t.id)).toBe(before.get(t.id))
      expect(new Set(after.values()).size).toBe(4)
    }
  })

  it('uses the local calendar day', () => {
    expect(localDay('2026-10-31T23:30:00Z')).toBe('2026-11-01') // Berlin
  })
})
