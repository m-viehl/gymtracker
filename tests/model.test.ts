import { describe, expect, it } from 'vitest'
import {
  bundleText, combine, emptyData, FormatError, monthKey, NewerVersionError, parseBundle, parseFile, readContent,
  type GymData, type Session,
} from '../src/model'
import { ex, session } from './fixtures'

function sample(): GymData {
  const d = emptyData()
  d.exercises = [ex('e1', { notes: 'Elbows tucked' }), ex('e2', { trackWeight: false })]
  d.sessionTypes = [{ id: 't1', name: 'Push', exerciseIds: ['e1', 'e2'] }]
  d.sessions = [
    session('s1', '2026-10-31T22:30:00Z', { // 23:30 in Berlin: still October
      selected: ['e1'], skipped: ['e2'],
      entries: [{ exerciseId: 'e1', sets: [{ weight: 42.5, reps: 10 }, { weight: 40, reps: 8 }], verdict: 'increase', note: 'easy', done: true }],
    }),
    session('s2', '2026-11-24T18:02:00Z', { end: null, endedBy: null, selected: ['e2'], entries: [{ exerciseId: 'e2', sets: [{ reps: 12 }], verdict: null, note: '', done: false }] }),
  ]
  return d
}

const byStart = (s: Session) => monthKey(s.start)

describe('files', () => {
  it('round-trips through a bundle', () => {
    const d = sample()
    const b = parseBundle(bundleText(d, byStart, new Date('2026-12-01T00:00:00Z')))
    expect([...b.files.keys()].sort()).toEqual(['exercises.json', 'session-types.json', 'sessions/2026-10.json', 'sessions/2026-11.json', 'settings.json'])
    expect(combine(b.files).data).toEqual(d)
  })

  it('groups sessions by local start month', () => {
    expect(monthKey('2026-10-31T22:30:00Z')).toBe('2026-10') // TZ=Europe/Berlin in vite.config.ts
    expect(monthKey('2026-10-31T23:30:00Z')).toBe('2026-11')
  })

  it('omits metrics that were not recorded and reads old nulls as missing', () => {
    const c = readContent('sessions/2026-11.json', {
      version: 1, sessions: [{ ...session('s', '2026-11-01T10:00:00Z'), entries: [{ exerciseId: 'e', sets: [{ weight: null, reps: 5 }], verdict: null, note: '' }] }],
    })
    expect(c.kind === 'month' && c.sessions[0].entries[0].sets[0]).toEqual({ reps: 5 })
    expect(c.kind === 'month' && c.sessions[0].entries[0].done).toBe(true) // entries from before the done flag were finished
  })

  it('fills defaults and ignores unknown fields', () => {
    expect(parseFile('settings.json', '{"version":1,"future":true}')).toEqual({ kind: 'settings', settings: { autoEndHours: 3, backupsToKeep: 30 } })
  })

  it('rejects broken files with a readable message', () => {
    expect(() => parseFile('exercises.json', '{"version":1,')).toThrow(FormatError)
    expect(() => parseFile('exercises.json', '{"version":1,"exercises":[{"id":"x"}]}')).toThrow(/exercises\[0\]\.name/)
    expect(() => parseFile('sessions/2026-11.json', '{"version":1,"sessions":[{"id":"s","start":"nope"}]}')).toThrow(/start/)
  })

  it('refuses newer versions', () => {
    expect(() => parseFile('settings.json', '{"version":2}')).toThrow(NewerVersionError)
    expect(() => parseBundle('{"kind":"gymtracker-bundle","version":2,"files":{}}')).toThrow(NewerVersionError)
  })

  it('rejects files that are not bundles', () => {
    expect(() => parseBundle('{"version":1,"exercises":[]}')).toThrow(/Not a Gym Tracker/)
  })

  it('keeps the most recently edited copy of a session found in two files', () => {
    const old = session('s', '2026-11-30T22:00:00Z')
    const newer = { ...old, lastEdit: '2026-12-01T10:00:00Z', selected: ['x'] }
    const { data, monthOf } = combine(new Map([
      ['sessions/2026-11.json', { kind: 'month' as const, month: '2026-11', sessions: [old] }],
      ['sessions/2026-12.json', { kind: 'month' as const, month: '2026-12', sessions: [newer] }],
    ]))
    expect(data.sessions).toEqual([newer])
    expect(monthOf.get('s')).toBe('2026-12')
  })
})
