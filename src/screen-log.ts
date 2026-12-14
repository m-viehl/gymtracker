// Logging one exercise in the current session (SPEC.md "Sessions" and "Screens" 4).

import type { Entry, SetEntry } from './model'
import {
  addSet, entryOf, exerciseById, formatSets, formatWeight, openSession, prefill, previousEntry, setEntry, stepReps, stepWeight, suggestedSet,
} from './rules'
import { app, back, delayed, formatDate, go, h, notesBlock, screen, stepper, verdictLabel, VERDICTS } from './ui'

/** Values the user changed or tapped, per session and exercise ("<set>:<metric>"). Only kept while the app runs. */
const touched = new Map<string, Set<string>>()

export function logScreen(exerciseId: string): HTMLElement {
  const d = app.store.data
  const s = openSession(d)
  const ex = exerciseById(d, exerciseId)
  if (!s || !ex) {
    setTimeout(() => go(s ? '#/session' : '#/', true))
    return h('div')
  }
  const prev = previousEntry(d, ex.id, s.id)
  const existing = entryOf(s, ex.id)
  // Not saved until something changes (or Done). Saved but not done = in progress.
  const entry: Entry = existing ? structuredClone(existing) : { exerciseId: ex.id, sets: prefill(ex, prev?.entry), verdict: null, note: '', done: false }
  const seen = touched.get(`${s.id}/${ex.id}`) ?? new Set<string>()
  touched.set(`${s.id}/${ex.id}`, seen)

  // Changes are saved 3 s after the last one, and at once on Done, when leaving the screen or when the app goes to the background.
  const save = delayed(3000, () => {
    const cur = openSession(app.store.data)
    if (cur) app.store.putSession(setEntry(cur, structuredClone(entry), new Date()))
  })

  // A value still equal to its suggestion (from last time, or the default) is grey until it is changed or tapped.
  const suggested = (i: number, m: 'weight' | 'reps') =>
    !entry.done && !seen.has(`${i}:${m}`) && entry.sets[i][m] === suggestedSet(ex, prev?.entry, i)[m]

  const metric = (i: number, m: 'weight' | 'reps', show: (v: number) => string, step: (v: number, dir: 1 | -1) => number) => {
    const set = entry.sets[i]
    const touch = () => {
      seen.add(`${i}:${m}`)
      el.classList.remove('suggested')
    }
    const el = stepper(show(set[m] ?? 0), (dir) => {
      set[m] = step(set[m] ?? 0, dir)
      touch()
      save()
      return show(set[m])
    }, `Set ${i + 1} ${m}`, () => {
      if (!suggested(i, m)) return
      touch()
      save()
    })
    el.classList.toggle('suggested', suggested(i, m))
    return el
  }

  const setRow = (_: SetEntry, i: number) => h('div', { class: 'set' },
    h('span', { class: 'set-no' }, String(i + 1)),
    ex.trackWeight ? metric(i, 'weight', formatWeight, stepWeight) : null,
    ex.trackReps ? metric(i, 'reps', String, stepReps) : null,
  )

  const removeSet = () => {
    entry.sets.pop()
    for (const m of ['weight', 'reps']) seen.delete(`${entry.sets.length}:${m}`)
    save()
  }
  const sets = h('div', { class: 'sets' })
  // Neither weight nor reps: only the number of sets (at least 1).
  const setCount = () => h('div', { class: 'set-count' },
    h('h2', { class: 'section' }, 'Sets'),
    stepper(String(entry.sets.length), (dir) => {
      if (dir > 0) entry.sets = addSet(ex, entry.sets)
      else if (entry.sets.length > 1) removeSet()
      save()
      return String(entry.sets.length)
    }, 'Sets'),
  )
  const renderSets = () => sets.replaceChildren(...(!ex.trackWeight && !ex.trackReps ? [setCount()] : [
    h('div', { class: 'set head' }, h('span', { class: 'set-no' }, '#'), ex.trackWeight ? h('span', null, 'Weight (kg)') : null, ex.trackReps ? h('span', null, 'Reps') : null),
    ...entry.sets.map(setRow),
    h('div', { class: 'row' },
      h('button', { disabled: entry.sets.length <= 1, onclick: () => { removeSet(); renderSets() } }, '➖ Remove set'),
      h('button', { onclick: () => { entry.sets = addSet(ex, entry.sets); save(); renderSets() } }, '➕ Add set'),
    ),
  ]))
  renderSets()

  const verdicts = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Verdict' })
  const renderVerdicts = () => verdicts.replaceChildren(...VERDICTS.map(({ v, label }) =>
    h('button', { class: entry.verdict === v ? 'on' : '', 'aria-pressed': String(entry.verdict === v), onclick: () => {
      entry.verdict = entry.verdict === v ? null : v
      save()
      renderVerdicts()
    } }, label)))
  renderVerdicts()

  const pos = s.selected.indexOf(ex.id)

  return screen(ex.name, '#/session',
    pos >= 0 ? h('p', { class: 'muted' }, `Exercise ${pos + 1} of ${s.selected.length}`) : null,
    h('section', { class: 'card prev' },
      h('h2', null, 'Last time'),
      prev
        ? [
            h('p', { class: 'muted small' }, formatDate(prev.session.start)),
            h('p', { class: 'sets-line' }, formatSets(ex, prev.entry.sets) || '–'),
            prev.entry.verdict ? h('p', null, verdictLabel(prev.entry.verdict)) : null,
            prev.entry.note ? h('p', { class: 'note' }, prev.entry.note) : null,
          ]
        : h('p', { class: 'muted' }, 'No previous run.'),
    ),
    sets,
    h('h2', { class: 'section' }, 'Verdict'),
    verdicts,
    h('h2', { class: 'section' }, 'Note for this session'),
    h('textarea', { rows: 2, value: entry.note, placeholder: 'How did it go?', oninput: (e: Event) => {
      entry.note = (e.target as HTMLTextAreaElement).value
      save()
    } }),
    notesBlock(ex),
    h('div', { class: 'row' },
      h('button', { onclick: () => go(`#/progress/${ex.id}`) }, '📈 Progress'),
      h('button', { class: 'primary big', onclick: () => {
        entry.done = true
        save()
        save.flush()
        back('#/session')
      } }, '✅ Done'),
    ),
  )
}
