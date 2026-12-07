// Session types: list and editor (SPEC.md "Screens" 8).

import { newId, type SessionType } from './model'
import { exerciseById, typeById } from './rules'
import { app, back, confirmDialog, debounce, go, h, promptDialog, screen } from './ui'

export function typesScreen(): HTMLElement {
  const d = app.store.data
  const add = async () => {
    const name = await promptDialog('New session type', '', 'Add')
    if (!name) return
    const t: SessionType = { id: newId(), name, exerciseIds: [] }
    app.store.putType(t)
    go(`#/type/${t.id}`)
  }
  return screen('Session types', '#/',
    h('button', { class: 'primary', onclick: add }, '➕ Add session type'),
    h('ul', { class: 'list' }, [...d.sessionTypes].sort((a, b) => a.name.localeCompare(b.name)).map((t) => h('li', null,
      h('button', { class: 'row-main', onclick: () => go(`#/type/${t.id}`) },
        h('span', { class: 'name' }, t.name),
        h('span', { class: 'muted small' }, t.exerciseIds.map((id) => exerciseById(d, id)?.name ?? '?').join(', ') || 'no exercises'),
      ),
    ))),
    d.sessionTypes.length ? null : h('p', { class: 'muted' }, 'No session types yet. A session type is a set of exercises, e.g. "Push" or "Legs".'),
  )
}

export function typeScreen(id: string): HTMLElement {
  const d = app.store.data
  let t = typeById(d, id)
  if (!t) {
    setTimeout(() => go('#/types', true))
    return h('div')
  }
  // Always start from the stored type, so a pending name save can't undo a reorder (and vice versa).
  const update = (change: Partial<SessionType>) => {
    t = { ...typeById(app.store.data, id)!, ...change }
    app.store.putType(t)
  }
  const saveName = debounce(400, (name: string) => { if (name.trim()) update({ name: name.trim() }) })
  const used = d.sessions.some((s) => s.typeId === id)
  const ids = t.exerciseIds
  const inType = ids.map((x) => exerciseById(d, x)).filter((e) => e !== undefined)
  // Archived exercises can't be added, only kept.
  const others = d.exercises.filter((e) => !e.archived && !ids.includes(e.id)).sort((a, b) => a.name.localeCompare(b.name))
  const move = (i: number, dir: -1 | 1) => {
    const next = [...ids]
    ;[next[i], next[i + dir]] = [next[i + dir], next[i]]
    update({ exerciseIds: next })
    app.refresh()
  }

  return screen(t.name, '#/types',
    h('label', { class: 'field' }, 'Name', h('input', { type: 'text', value: t.name, oninput: (e: Event) => saveName((e.target as HTMLInputElement).value) })),
    h('h2', { class: 'section' }, 'Exercises, in session order'),
    inType.length ? null : h('p', { class: 'muted' }, 'None yet. Tick exercises below to add them.'),
    h('ol', { class: 'list checks ordered' }, inType.map((e, i) => h('li', null,
      h('label', { class: 'toggle' },
        h('input', { type: 'checkbox', checked: true, onchange: () => {
          update({ exerciseIds: ids.filter((x) => x !== e.id) })
          app.refresh()
        } }),
        h('span', { class: 'pos' }, `${i + 1}.`), ` ${e.name}`, e.archived ? h('span', { class: 'muted' }, ' (archived)') : null,
      ),
      h('span', { class: 'order' },
        h('button', { 'aria-label': `Move ${e.name} up`, disabled: i === 0, onclick: () => move(i, -1) }, '⬆️'),
        h('button', { 'aria-label': `Move ${e.name} down`, disabled: i === inType.length - 1, onclick: () => move(i, 1) }, '⬇️'),
      ),
    ))),
    others.length ? h('h2', { class: 'section' }, 'Other exercises') : null,
    h('ul', { class: 'list checks' }, others.map((e) => h('li', null,
      h('label', { class: 'toggle' },
        h('input', { type: 'checkbox', checked: false, onchange: () => {
          update({ exerciseIds: [...ids, e.id] })
          app.refresh()
        } }),
        ` ${e.name}`,
      ),
    ))),
    d.exercises.length ? null : h('p', { class: 'muted' }, 'No exercises yet.', h('button', { class: 'link', onclick: () => go('#/exercises') }, 'Add some')),
    h('div', { class: 'stack' },
      used
        ? h('p', { class: 'muted small' }, 'This type is used by sessions, so it can\'t be deleted.')
        : h('button', { class: 'danger-outline', onclick: async () => {
            if (!(await confirmDialog('Delete session type?', `"${t!.name}" will be deleted.`, 'Delete', true))) return
            app.store.deleteType(id)
            back('#/types')
          } }, '🗑️ Delete session type'),
    ),
  )
}
