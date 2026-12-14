// Demo data for the browser preview (`?demo`) and UI screenshots. Not used on Android.

import { MemoryFolder } from './folder'
import { newId, type Exercise, type SetEntry } from './model'
import { Store } from './store'

/** Fills a fresh fake folder named "Demo" with a few weeks of training and makes it the current folder. */
export async function seedDemo(now = new Date()): Promise<void> {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('gym-')) localStorage.removeItem(k)
  } catch {
    return
  }
  const folder = new MemoryFolder('Demo', 'gym-folder:Demo')
  const store = await Store.load(folder, now)
  const ex = (name: string, o: Partial<Exercise> = {}): Exercise => {
    const e = { id: newId(), name, trackWeight: true, trackReps: true, defaultSets: 3, notes: '', archived: false, ...o }
    store.putExercise(e)
    return e
  }
  const bench = ex('Bench press', { notes: 'Elbows tucked, pause on chest.' })
  const ohp = ex('Overhead press')
  const dips = ex('Dips', { trackWeight: false })
  const squat = ex('Squat', { defaultSets: 4, notes: 'Rack height 5' })
  const rdl = ex('Romanian deadlift')
  const calves = ex('Calf raises', { trackReps: false })
  const push = { id: newId(), name: 'Push', exerciseIds: [bench.id, ohp.id, dips.id] }
  const legs = { id: newId(), name: 'Legs', exerciseIds: [squat.id, rdl.id, calves.id] }
  store.putType(push)
  store.putType(legs)

  const sets = (n: number, weight: number | null, reps: number): SetEntry[] =>
    Array.from({ length: n }, (_, i) => (weight === null ? { reps: reps - i } : { weight, reps: reps - i }))
  const day = 24 * 3600_000
  for (let w = 10; w >= 1; w--) {
    for (const [type, offset] of [[push, 3], [legs, 1]] as const) {
      const start = new Date(now.getTime() - w * 7 * day - offset * day)
      start.setHours(18, 0, 0, 0)
      const end = new Date(start.getTime() + 70 * 60_000).toISOString()
      const k = 10 - w
      const entries = type === push
        ? [
            { exerciseId: bench.id, sets: sets(3, 40 + 2.5 * Math.floor(k / 2), 10), verdict: k % 2 ? 'increase' as const : 'keep' as const, note: k === 3 ? 'Felt strong' : '', done: true },
            { exerciseId: ohp.id, sets: sets(3, 25 + 2.5 * Math.floor(k / 3), 8), verdict: null, note: '', done: true },
            { exerciseId: dips.id, sets: sets(3, null, 8 + k), verdict: null, note: '', done: true },
          ]
        : [
            { exerciseId: squat.id, sets: sets(4, 60 + 5 * k, 8), verdict: 'increase' as const, note: '', done: true },
            { exerciseId: rdl.id, sets: sets(3, 50 + 2.5 * k, 10), verdict: null, note: '', done: true },
          ]
      store.putSession({
        id: newId(), typeId: type.id, start: start.toISOString(), end, lastEdit: end, endedBy: 'manual',
        selected: type.exerciseIds.filter((id) => entries.some((e) => e.exerciseId === id)),
        skipped: type.exerciseIds.filter((id) => !entries.some((e) => e.exerciseId === id)),
        entries,
      })
    }
  }
  await store.flushOrThrow()
  localStorage.setItem('gym-current-folder', 'Demo')
}
