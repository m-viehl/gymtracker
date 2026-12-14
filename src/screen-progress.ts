// Progress plot for one exercise (SPEC.md "Screens" 7): two stacked SVG charts, one point per session, evenly spaced.

import { exerciseById, formatSets, formatWeight, progress, type ProgressPoint } from './rules'
import { app, formatDate, go, h, screen, verdictLabel } from './ui'

const SVG = 'http://www.w3.org/2000/svg'

function s(tag: string, attrs: Record<string, string | number>, ...children: (SVGElement | string)[]): SVGElement {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  el.append(...children)
  return el
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/**
 * A line chart of [values] (null = no point). Calls [onPick] with the index of a tapped point.
 * Each dot carries data-i (its index in [points]) so the screen can highlight the selected session in every chart.
 */
function chart(title: string, unit: string, points: ProgressPoint[], value: (p: ProgressPoint) => number | null, onPick: (i: number) => void): HTMLElement {
  const W = 340, H = 150, L = 40, R = 12, T = 12, B = 26
  const vals = points.map(value)
  const present = vals.filter((v): v is number => v !== null)
  if (!present.length) return h('section', { class: 'chart' }, h('h2', null, title), h('p', { class: 'muted' }, 'No data yet.'))
  // Round axis ends to a "nice" step so the labels are 40 / 45 / 50 rather than 39.4 / 42.9 / 46.4.
  const minV = Math.min(...present), maxV = Math.max(...present)
  const step = [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100].find((x) => x * 2 >= maxV - minV) ?? 100
  let lo = Math.max(0, Math.floor(minV / step) * step), hi = Math.ceil(maxV / step) * step
  if (hi - lo < 2 * step) { lo = Math.max(0, lo - step); hi = lo + 2 * step }
  const x = (i: number) => (points.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (points.length - 1))
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo))
  const fmt = (v: number) => formatWeight(Math.round(v * 10) / 10)

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'plot', role: 'img', 'aria-label': title })
  for (const v of [lo, (lo + hi) / 2, hi]) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }))
    svg.append(s('text', { x: L - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, fmt(v)))
  }
  // Date labels: at most ~5, always including first and last. A regular label too close to the last one is dropped, so they can't overlap.
  const every = Math.max(1, Math.ceil(points.length / 5))
  const last = points.length - 1
  points.forEach((p, i) => {
    if (i === last || (i % every === 0 && (i === 0 || x(last) - x(i) >= 60)))
      svg.append(s('text', { x: x(i), y: H - 8, class: 'axis', 'text-anchor': i === 0 && points.length > 1 ? 'start' : i === points.length - 1 && points.length > 1 ? 'end' : 'middle' }, shortDate(p.session.start)))
  })
  const coords = vals.flatMap((v, i) => (v === null ? [] : [`${x(i)},${y(v)}`]))
  svg.append(s('polyline', { points: coords.join(' '), class: 'line' }))
  vals.forEach((v, i) => {
    if (v === null) return
    const dot = s('circle', { cx: x(i), cy: y(v), r: 4.5, class: points[i].session.end === null ? 'dot current' : 'dot', 'data-i': i })
    const hit = s('circle', { cx: x(i), cy: y(v), r: 14, class: 'hit' }, s('title', {}, `${shortDate(points[i].session.start)}: ${fmt(v)} ${unit}`))
    hit.addEventListener('click', () => onPick(i))
    svg.append(dot, hit)
  })
  return h('section', { class: 'chart' }, h('h2', null, title), svg)
}

export function progressScreen(id: string): HTMLElement {
  const d = app.store.data
  const ex = exerciseById(d, id)
  if (!ex) {
    setTimeout(() => go('#/', true))
    return h('div')
  }
  const points = progress(d, ex)
  const detail = h('div', { class: 'card detail', hidden: true })
  const charts: HTMLElement[] = []
  const rows: HTMLElement[] = []
  // The selected session: its dot is highlighted in both charts, its history row too, and its details are shown above the history.
  const pick = (i: number) => {
    const p = points[i]
    for (const c of charts) for (const dot of c.querySelectorAll('.dot')) dot.classList.toggle('selected', dot.getAttribute('data-i') === String(i))
    rows.forEach((r, k) => r.classList.toggle('selected', k === i))
    detail.hidden = false
    detail.replaceChildren(
      h('strong', null, formatDate(p.session.start), p.session.end === null ? h('span', { class: 'muted' }, ' · in progress') : null),
      h('p', null, formatSets(ex, p.entry.sets)),
      h('p', { class: 'muted small' }, [
        p.avgWeight !== null ? `avg ${formatWeight(Math.round(p.avgWeight * 10) / 10)} kg` : '',
        p.avgReps !== null ? `avg ${Math.round(p.avgReps * 10) / 10} reps` : '',
      ].filter(Boolean).join(' · ')),
    )
  }
  if (points.length && ex.trackWeight) charts.push(chart('Average weight per set (kg)', 'kg', points, (p) => p.avgWeight, pick))
  if (points.length && ex.trackReps) charts.push(chart('Average reps per set', 'reps', points, (p) => p.avgReps, pick))
  points.forEach((p, i) => rows.push(h('li', { onclick: () => pick(i) },
    h('div', null, h('strong', null, formatDate(p.session.start)),
      p.session.end === null ? h('span', { class: 'muted' }, ' · in progress') : null,
      p.entry.verdict ? h('span', null, ` · ${verdictLabel(p.entry.verdict)}`) : null),
    h('div', null, formatSets(ex, p.entry.sets)),
    p.entry.note ? h('div', { class: 'note' }, p.entry.note) : null,
  )))
  return screen(`${ex.name}: progress`, `#/exercise/${id}`,
    points.length ? null : h('p', { class: 'muted' }, 'Nothing logged for this exercise yet.'),
    points.length && !ex.trackWeight && !ex.trackReps ? h('p', { class: 'muted' }, 'This exercise records only the number of sets, so there is nothing to plot.') : null,
    charts,
    detail,
    points.length ? h('h2', { class: 'section' }, 'History') : null,
    h('ul', { class: 'list history' }, [...rows].reverse()),
  )
}
