// Tiny DOM helpers, dialogs and shared widgets. Screens build their DOM with h() and re-render via app.refresh().

import type { Platform } from './folder'
import type { Exercise, Verdict } from './model'
import type { Store } from './store'

/** Shared app state, set up by main.ts. */
export const app = {
  store: null as unknown as Store,
  platform: null as unknown as Platform,
  /** Re-renders the current screen (keeps the scroll position). */
  refresh: () => {},
  /** Renders the screen for the current URL, scrolled to the top. */
  show: () => {},
  /** Replaces the store (after changing folders). */
  setStore: (_s: Store) => {},
}

type Child = Node | string | number | null | undefined | false | Child[]
type Props = Record<string, unknown> | null

export function h(tag: string, props: Props = null, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener)
    else if (k === 'class') el.className = String(v)
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  append(el, children)
  return el
}

function append(el: HTMLElement, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue
    if (Array.isArray(c)) append(el, c)
    else el.append(c instanceof Node ? c : String(c))
  }
}

// Navigation: each history entry remembers how deep inside the app it is, so "back" never leaves the app by accident.

const depth = () => (history.state as { d?: number } | null)?.d ?? 0

/** Opens [hash] as a new screen, or instead of the current one with [replace]. */
export function go(hash: string, replace = false) {
  if (replace) history.replaceState({ d: depth() }, '', hash)
  else history.pushState({ d: depth() + 1 }, '', hash)
  app.show()
}

/** Back to the previous screen, or to [fallback] if this is the first one. Returns false if there is nowhere to go. */
export function back(fallback: string | null = null): boolean {
  if (depth() > 0) history.back()
  else if (fallback !== null && location.hash !== fallback) go(fallback, true)
  else return false
  return true
}

/** Screen frame: a top bar with back button and title, then the content. */
export function screen(title: string, parent: string | null, ...content: Child[]): HTMLElement {
  return h('div', { class: 'screen' },
    h('header', { class: 'bar' },
      parent !== null ? h('button', { class: 'icon', 'aria-label': 'Back', onclick: () => back(parent) }, '‹') : null,
      h('h1', null, title),
    ),
    statusBanner(),
    h('div', { class: 'content' }, ...content),
  )
}

function statusBanner(): HTMLElement | null {
  const err = app.store?.error
  if (!err) return null
  return h('div', { class: 'banner error', role: 'alert' },
    h('p', null, err),
    h('p', null, 'Your changes are kept in the app and saved as soon as the folder works again.'),
    h('div', { class: 'row' },
      h('button', { onclick: async () => { await app.store.flush(); app.refresh() } }, 'Retry'),
      h('button', { onclick: () => go('#/settings') }, 'Folder settings'),
    ),
  )
}

// Delayed saves: a screen collects changes and saves them a moment after the last one. They are saved at once when the screen is left
// or re-rendered (flushScreen + leaveScreen in main.ts) and when the app goes to the background (lock, home button).

let flushers: (() => void)[] = []

/** Saves all pending changes of the current screen now. */
export function flushScreen() {
  for (const f of flushers) f()
}

/** Called before another screen (or the same one again) is rendered. */
export function leaveScreen() {
  flushScreen()
  flushers = []
}

export type Delayed<A extends unknown[]> = ((...a: A) => void) & { flush: () => void }

/** Calls [fn] with the latest arguments [ms] after the last call, or earlier on flush. Bound to the screen being built. */
export function delayed<A extends unknown[]>(ms: number, fn: (...a: A) => void): Delayed<A> {
  let t: ReturnType<typeof setTimeout> | undefined
  let pending: A | null = null
  const flush = () => {
    clearTimeout(t)
    if (!pending) return
    const a = pending
    pending = null
    fn(...a)
  }
  flushers.push(flush)
  const call = (...a: A) => {
    pending = a
    clearTimeout(t)
    t = setTimeout(flush, ms)
  }
  return Object.assign(call, { flush })
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

// --- Widgets ---

export const VERDICTS: { v: Verdict; label: string }[] = [
  { v: 'decrease', label: '⬇️ Decrease' },
  { v: 'keep', label: '🟰 Keep' },
  { v: 'increase', label: '⬆️ Increase' },
]

export const verdictLabel = (v: Verdict | null) => VERDICTS.find((x) => x.v === v)?.label ?? ''

/** "−  value  +" with big buttons. [label] is updated in place, so tapping doesn't re-render the screen. */
export function stepper(text: string, onStep: (dir: 1 | -1) => string, label = '', onTap?: () => void): HTMLElement {
  // A plain span, not an input: tapping it never opens the keyboard.
  const value = h('span', { class: 'value', onclick: onTap }, text)
  const step = (dir: 1 | -1) => () => { value.textContent = onStep(dir) }
  return h('div', { class: 'stepper' },
    h('button', { 'aria-label': `${label} minus`, onclick: step(-1) }, '➖'),
    value,
    h('button', { 'aria-label': `${label} plus`, onclick: step(1) }, '➕'),
  )
}

/** The exercise's global notes, editable (shared by Log and Exercise). */
export function notesBlock(ex: Exercise): HTMLElement {
  // From the stored exercise, so a delayed notes save can't undo another change to it (and vice versa).
  const save = delayed(1000, (text: string) => app.store.putExercise({ ...(app.store.data.exercises.find((e) => e.id === ex.id) ?? ex), notes: text }))
  return h('div', { class: 'notes' },
    h('h2', { class: 'section' }, 'Exercise notes'),
    h('textarea', { rows: 3, placeholder: 'Notes for every session (technique, machine settings, …)', value: ex.notes, oninput: (e: Event) => {
      ex = { ...ex, notes: (e.target as HTMLTextAreaElement).value }
      save(ex.notes)
    } }),
  )
}

// --- Dialogs ---

function modal(build: (close: (v: unknown) => void) => Child[]): Promise<unknown> {
  return new Promise((resolve) => {
    const d = h('dialog', { class: 'dialog' }) as HTMLDialogElement
    const close = (v: unknown) => {
      d.close()
      d.remove()
      resolve(v)
    }
    append(d, build(close))
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(null) })
    document.body.append(d)
    d.showModal()
  })
}

export async function confirmDialog(title: string, message: Child, ok = 'OK', danger = false): Promise<boolean> {
  return (await modal((close) => [
    h('h2', null, title),
    h('div', { class: 'msg' }, message),
    h('div', { class: 'actions' },
      h('button', { onclick: () => close(false) }, 'Cancel'),
      h('button', { class: danger ? 'danger' : 'primary', onclick: () => close(true) }, ok),
    ),
  ])) === true
}

export async function alertDialog(title: string, message: Child): Promise<void> {
  await modal((close) => [h('h2', null, title), h('div', { class: 'msg' }, message), h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => close(true) }, 'OK'))])
}

export async function promptDialog(title: string, initial = '', ok = 'OK'): Promise<string | null> {
  return (await modal((close) => {
    const input = h('input', { type: 'text', value: initial }) as HTMLInputElement
    const submit = () => { if (input.value.trim()) close(input.value.trim()) }
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit() })
    setTimeout(() => input.focus())
    return [
      h('h2', null, title),
      input,
      h('div', { class: 'actions' }, h('button', { onclick: () => close(null) }, 'Cancel'), h('button', { class: 'primary', onclick: submit }, ok)),
    ]
  })) as string | null
}

/** A list of choices; resolves to the chosen key or null. */
export async function choiceDialog(title: string, message: Child, choices: { key: string; label: string; class?: string }[]): Promise<string | null> {
  return (await modal((close) => [
    h('h2', null, title),
    message ? h('div', { class: 'msg' }, message) : null,
    h('div', { class: 'choices' }, choices.map((c) => h('button', { class: c.class ?? '', onclick: () => close(c.key) }, c.label))),
    h('div', { class: 'actions' }, h('button', { onclick: () => close(null) }, 'Cancel')),
  ])) as string | null
}

/** Shows [fn]'s error in a dialog instead of failing silently. Returns false on error. */
export async function attempt(what: string, fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn()
    return true
  } catch (e) {
    await alertDialog(what, (e as Error).message)
    return false
  } finally {
    app.refresh()
  }
}
