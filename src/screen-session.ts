// The current session: selected exercises with Skip, skipped section, add exercise, end (SPEC.md "Screens" 3).

import { doneCount, entryOf, exerciseById, formatSets, openSession, select, skip, typeById } from './rules'
import { app, choiceDialog, confirmDialog, formatTime, go, h, screen } from './ui'

export function sessionScreen(): HTMLElement {
  const d = app.store.data
  const s = openSession(d)
  if (!s) {
    setTimeout(() => go('#/', true))
    return h('div')
  }
  const order = typeById(d, s.typeId)?.exerciseIds ?? []
  const name = (id: string) => exerciseById(d, id)?.name ?? '(unknown exercise)'

  const doSkip = async (id: string) => {
    const e = entryOf(s, id)
    if (e && !(await confirmDialog('Skip exercise?', `${name(id)} already has data (${formatSets(exerciseById(d, id), e.sets)}). Skipping discards it.`, 'Skip and discard', true))) return
    app.store.putSession(skip(s, id, new Date()))
    app.refresh()
  }

  const addExercise = async () => {
    const candidates = d.exercises.filter((e) => !e.archived && !s.selected.includes(e.id)).sort((a, b) => a.name.localeCompare(b.name))
    if (!candidates.length) return void (await confirmDialog('Add exercise', 'All exercises are already in this session.'))
    const id = await choiceDialog('Add exercise', null, candidates.map((e) => ({ key: e.id, label: e.name })))
    if (!id) return
    app.store.putSession(select(s, id, new Date(), order))
    app.refresh()
  }

  const end = async () => {
    const missing = s.selected.length - doneCount(s)
    const msg = missing > 0 ? `${missing} exercise${missing > 1 ? 's are' : ' is'} not done yet.` : 'All exercises are done.'
    if (!(await confirmDialog('End session?', msg, 'End session'))) return
    // The backup is written in the background; a failure shows in the status banner.
    void app.store.endSession(s)
    go('#/', true)
  }

  const skipped = s.skipped.filter((id) => !s.selected.includes(id))
  return screen(`${typeById(d, s.typeId)?.name ?? 'Session'}`, '#/',
    h('p', { class: 'muted' }, `Started ${formatTime(s.start)} · ${doneCount(s)}/${s.selected.length} done`),
    h('ul', { class: 'list exercises' }, s.selected.map((id) => {
      const e = entryOf(s, id)
      return h('li', { class: e?.done ? 'done' : e ? 'active' : '' },
        h('button', { class: 'row-main', onclick: () => go(`#/log/${id}`) },
          h('span', { class: 'check', 'aria-hidden': 'true' }, e?.done ? '✅' : e ? '✏️' : '⬜'),
          h('span', { class: 'text' },
            h('span', { class: 'name' }, name(id)),
            h('span', { class: 'muted small' }, e ? `${e.done ? '' : 'in progress · '}${formatSets(exerciseById(d, id), e.sets)}` : 'not started'),
          ),
        ),
        h('button', { class: 'skip', disabled: e?.done === true, onclick: () => doSkip(id) }, '⏭️ Skip'),
      )
    })),
    s.selected.length ? null : h('p', { class: 'muted' }, 'No exercises selected.'),
    skipped.length
      ? h('details', { class: 'skipped' },
          h('summary', null, `Skipped (${skipped.length})`),
          h('ul', { class: 'list' }, skipped.map((id) => h('li', null,
            h('span', { class: 'name' }, name(id)),
            h('button', { onclick: () => { app.store.putSession(select(s, id, new Date(), order)); app.refresh() } }, '↩️ Put back'),
          ))),
        )
      : null,
    h('div', { class: 'stack' },
      h('button', { onclick: addExercise }, '➕ Add exercise'),
      h('button', { class: 'danger-outline', onclick: end }, '🏁 End session'),
    ),
  )
}
