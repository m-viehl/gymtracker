import type { Exercise, Session } from '../src/model'

export const ex = (id: string, o: Partial<Exercise> = {}): Exercise => ({
  id, name: id, trackWeight: true, trackReps: true, defaultSets: 3, notes: '', archived: false, ...o,
})

export const session = (id: string, start: string, o: Partial<Session> = {}): Session => ({
  id, typeId: 't1', start, end: start, lastEdit: start, endedBy: 'manual', selected: [], skipped: [], entries: [], ...o,
})
