// Home: start or resume a session, a calendar of the last months colored by session type, recent sessions (SPEC.md "Screens" 2).

import type { GymData, Session } from './model'
import { doneCount, exerciseById, formatSets, localDay, openSession, startSession, typeById, typeColors } from './rules'
import { app, attempt, confirmDialog, formatDate, formatTime, go, h, screen } from './ui'

const CALENDAR_MONTHS = 4

/** Asks, then deletes a finished session (a snapshot is taken first). */
async function deleteSession(d: GymData, s: Session) {
  const what = `${typeById(d, s.typeId)?.name ?? 'Session'} on ${formatDate(s.start)}`
  if (!(await confirmDialog('Delete session?', `${what} with ${s.entries.length} exercises will be deleted. A backup is taken first.`, 'Delete', true))) return
  await attempt('Deleting the session', () => app.store.deleteSession(s.id))
}

/** One session, expandable to its exercises and sets. */
function sessionItem(d: GymData, s: Session, color: string, open = false): HTMLElement {
  return h('li', null,
    h('details', { open },
      h('summary', null,
        h('span', { class: 'dot', style: `background:${color}` }),
        h('strong', null, typeById(d, s.typeId)?.name ?? 'Session'),
        h('span', { class: 'muted' }, ` · ${formatDate(s.start)} · ${s.entries.length} exercises${s.end === null ? ' · in progress' : s.endedBy === 'auto' ? ' · auto-ended' : ''}`),
      ),
      h('ul', { class: 'entries' }, s.selected.map((id) => {
        const e = s.entries.find((x) => x.exerciseId === id)
        const ex = exerciseById(d, id)
        return e ? h('li', null, h('span', null, ex?.name ?? '(unknown exercise)'), h('span', { class: 'muted' }, formatSets(ex, e.sets))) : null
      })),
      s.end !== null ? h('button', { class: 'danger-outline small', onclick: () => deleteSession(d, s) }, '🗑️ Delete session') : null,
    ),
  )
}

/** The last few months as small month grids (Monday first, newest month first). Days with sessions are filled with the type's color. */
function calendar(d: GymData, color: (s: Session) => string, onDay: (day: string, sessions: Session[]) => void): HTMLElement {
  const byDay = new Map<string, Session[]>()
  for (const s of d.sessions) byDay.set(localDay(s.start), [...(byDay.get(localDay(s.start)) ?? []), s])
  const now = new Date()
  const today = localDay(now.toISOString())
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'narrow' })) // 2024-01-01 is a Monday

  const months = Array.from({ length: CALENDAR_MONTHS }, (_, m) => {
    const first = new Date(now.getFullYear(), now.getMonth() - m, 1)
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
    const cells: HTMLElement[] = weekdays.map((w) => h('span', { class: 'wd' }, w))
    for (let i = 0; i < (first.getDay() + 6) % 7; i++) cells.push(h('span'))
    for (let day = 1; day <= days; day++) {
      const key = localDay(new Date(first.getFullYear(), first.getMonth(), day, 12).toISOString())
      const sessions = byDay.get(key) ?? []
      const cls = `day${key === today ? ' today' : ''}${key > today ? ' future' : ''}`
      if (!sessions.length) {
        cells.push(h('span', { class: cls }, day))
        continue
      }
      // Two sessions on one day: split the cell diagonally.
      const colors = sessions.map(color)
      const bg = colors.length === 1 ? colors[0] : `linear-gradient(135deg, ${colors[0]} 50%, ${colors[1]} 50%)`
      const names = sessions.map((s) => typeById(d, s.typeId)?.name ?? 'Session').join(', ')
      cells.push(h('button', { class: `${cls} trained`, style: `background:${bg}`, 'aria-label': `${formatDate(new Date(first.getFullYear(), first.getMonth(), day, 12).toISOString())}: ${names}`, onclick: () => onDay(key, sessions) }, day))
    }
    return h('div', { class: 'month' },
      h('h3', null, first.toLocaleDateString(undefined, { month: 'long', year: first.getFullYear() === now.getFullYear() ? undefined : 'numeric' })),
      h('div', { class: 'month-grid' }, cells),
    )
  })
  return h('div', { class: 'calendar' }, months)
}

export function homeScreen(): HTMLElement {
  const d = app.store.data
  const open = openSession(d)
  const types = [...d.sessionTypes].sort((a, b) => a.name.localeCompare(b.name))
  const recent = [...d.sessions].sort((a, b) => b.start.localeCompare(a.start)).slice(0, 20)
  const palette = typeColors(d)
  const typeColor = (typeId: string | null) => {
    const i = palette.get(typeId ?? '')
    return i === undefined ? 'var(--muted)' : `var(--type-${i})`
  }
  const color = (s: Session) => typeColor(s.typeId)

  const start = open
    ? h('section', { class: 'card accent' },
        h('h2', null, 'Session in progress'),
        h('p', null, `${typeById(d, open.typeId)?.name ?? 'Session'} · started ${formatTime(open.start)} · ${doneCount(open)}/${open.selected.length} done`),
        h('div', { class: 'row' },
          h('button', { class: 'primary big', onclick: () => go('#/session') }, '▶️ Resume session'),
          h('button', { class: 'danger-outline', onclick: async () => {
            const logged = open.entries.length
            const msg = `${logged ? `${logged} logged exercise${logged > 1 ? 's' : ''} will be lost.` : 'Nothing has been logged yet.'} A backup is taken first.`
            if (await confirmDialog('Abort session?', msg, 'Abort session', true)) await attempt('Aborting the session', () => app.store.deleteSession(open.id))
          } }, '🗑️ Abort'),
        ),
      )
    : h('section', { class: 'card' },
        h('h2', null, 'Start a session'),
        types.length
          ? h('div', { class: 'grid' }, types.map((t) => h('button', { class: 'primary big', style: `background:${typeColor(t.id)};border-color:${typeColor(t.id)};color:#fff`, onclick: () => {
              app.store.putSession(startSession(t, d, new Date()))
              go('#/session')
            } }, t.name)))
          : h('p', { class: 'muted' }, d.exercises.length ? 'Create a session type first.' : 'Add some exercises, then create a session type.'),
      )

  const dayDetail = h('ul', { class: 'list day-detail' })
  const showDay = (_day: string, sessions: Session[]) => {
    dayDetail.replaceChildren(...sessions.map((s) => sessionItem(d, s, color(s), true)))
    dayDetail.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
  const usedTypes = types.filter((t) => d.sessions.some((s) => s.typeId === t.id))

  return screen('Gym Tracker', null,
    start,
    h('nav', { class: 'links' },
      h('button', { onclick: () => go('#/exercises') }, '🏋️ Exercises'),
      h('button', { onclick: () => go('#/types') }, '🗂️ Session types'),
      h('button', { onclick: () => go('#/settings') }, '⚙️ Settings'),
    ),
    d.sessions.length
      ? [
          calendar(d, color, showDay),
          h('div', { class: 'legend' }, usedTypes.map((t) => h('span', null, h('span', { class: 'dot', style: `background:${typeColor(t.id)}` }), t.name))),
          dayDetail,
          h('details', { class: 'recent' },
            h('summary', null, `Recent sessions (${recent.length})`),
            h('ul', { class: 'list' }, recent.map((s) => sessionItem(d, s, color(s)))),
          ),
        ]
      : null,
  )
}
