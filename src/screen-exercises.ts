// Exercise list and the exercise editor (SPEC.md "Screens" 5 and 6).

import { newId, type Exercise } from './model'
import { exerciseById } from './rules'
import { app, debounce, go, h, notesBlock, promptDialog, screen, stepper } from './ui'

let showArchived = false

export function exercisesScreen(): HTMLElement {
  const list = app.store.data.exercises.filter((e) => showArchived || !e.archived).sort((a, b) => a.name.localeCompare(b.name))
  const add = async () => {
    const name = await promptDialog('New exercise', '', 'Add')
    if (!name) return
    const ex: Exercise = { id: newId(), name, trackWeight: true, trackReps: true, defaultSets: 3, notes: '', archived: false }
    app.store.putExercise(ex)
    go(`#/exercise/${ex.id}`)
  }
  return screen('Exercises', '#/',
    h('button', { class: 'primary', onclick: add }, '➕ Add exercise'),
    h('ul', { class: 'list' }, list.map((e) => h('li', { class: e.archived ? 'archived' : '' },
      h('button', { class: 'row-main', onclick: () => go(`#/exercise/${e.id}`) },
        h('span', { class: 'name' }, e.name),
        h('span', { class: 'muted small' }, [e.trackWeight && 'weight', e.trackReps && 'reps'].filter(Boolean).join(' + ') + (e.archived ? ' · archived' : '')),
      ),
    ))),
    list.length ? null : h('p', { class: 'muted' }, 'No exercises yet.'),
    h('label', { class: 'toggle' },
      h('input', { type: 'checkbox', checked: showArchived, onchange: (e: Event) => { showArchived = (e.target as HTMLInputElement).checked; app.refresh() } }),
      ' Show archived',
    ),
  )
}

export function exerciseScreen(id: string): HTMLElement {
  let ex = exerciseById(app.store.data, id)
  if (!ex) {
    setTimeout(() => go('#/exercises', true))
    return h('div')
  }
  // Always start from the stored exercise, so a pending name save can't undo another change (and vice versa).
  const update = (change: Partial<Exercise>) => {
    ex = { ...exerciseById(app.store.data, id)!, ...change }
    app.store.putExercise(ex)
  }
  const saveName = debounce(400, (name: string) => { if (name.trim()) update({ name: name.trim() }) })

  const metric = (key: 'trackWeight' | 'trackReps', label: string) => h('label', { class: 'toggle' },
    h('input', { type: 'checkbox', checked: ex![key], onchange: (e: Event) => {
      const input = e.target as HTMLInputElement
      const other = key === 'trackWeight' ? ex!.trackReps : ex!.trackWeight
      if (!input.checked && !other) {
        input.checked = true // at least one metric
        return
      }
      update({ [key]: input.checked })
    } }),
    ` ${label}`,
  )

  return screen(ex.name, '#/exercises',
    h('label', { class: 'field' }, 'Name', h('input', { type: 'text', value: ex.name, oninput: (e: Event) => saveName((e.target as HTMLInputElement).value) })),
    h('h2', { class: 'section' }, 'Record per set'),
    metric('trackWeight', 'Weight'),
    metric('trackReps', 'Reps'),
    h('p', { class: 'muted small' }, 'Turning a metric off only hides it; recorded values are kept and come back when you turn it on again.'),
    h('h2', { class: 'section' }, 'Default number of sets'),
    stepper(String(ex.defaultSets), (dir) => {
      update({ defaultSets: Math.min(20, Math.max(1, ex!.defaultSets + dir)) })
      return String(ex!.defaultSets)
    }, 'Default sets'),
    notesBlock(ex, true),
    h('div', { class: 'stack' },
      h('button', { onclick: () => go(`#/progress/${ex!.id}`) }, '📈 Progress'),
      h('button', { onclick: () => { update({ archived: !ex!.archived }); app.refresh() } }, ex.archived ? '📤 Unarchive' : '🗄️ Archive'),
    ),
    ex.archived ? h('p', { class: 'muted small' }, 'Archived: kept in history and progress, hidden from pickers.') : null,
  )
}
