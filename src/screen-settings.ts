// Settings and the first-launch "Choose folder" screen (SPEC.md "Screens" 1 and 9, "Storage").

import type { Folder } from './folder'
import { backupTime, stamp, summary, type Summary } from './rules'
import { hasData, listBackups, parseIncoming, Store, type Incoming } from './store'
import { alertDialog, app, attempt, choiceDialog, confirmDialog, formatDate, formatTime, h, screen, stepper } from './ui'

function describe(s: Summary): string {
  const range = s.first && s.last ? `, ${formatDate(s.first)} – ${formatDate(s.last)}` : ''
  return `${s.exercises} exercises, ${s.sessions} sessions${range}`
}

/** First launch, or no folder set: pick one, then load whatever is in it. */
export function setupScreen(onReady: (s: Store) => void): HTMLElement {
  const choose = async () => {
    const folder = await app.platform.pick()
    if (!folder) return
    await attempt('Opening the folder', async () => {
      const store = await Store.load(folder)
      await app.platform.setCurrent(folder)
      onReady(store)
    })
  }
  return h('div', { class: 'screen setup' },
    h('div', { class: 'content' },
      h('h1', null, 'Gym Tracker'),
      h('p', null, 'Your training data is stored as JSON files in a folder you choose, for example ', h('code', null, 'Documents/GymTracker'), '.'),
      h('p', null, 'You can back up or sync that folder with any tool. If the folder already has Gym Tracker data (e.g. after reinstalling), it is loaded.'),
      h('button', { class: 'primary big', onclick: choose }, '📁 Choose folder'),
    ),
  )
}

/** Error screen when the folder can't be loaded (gone, or data from a newer app version). */
export function loadErrorScreen(folder: Folder, error: Error, onReady: (s: Store) => void): HTMLElement {
  const retry = (f: Folder) => attempt('Opening the folder', async () => {
    const store = await Store.load(f)
    await app.platform.setCurrent(f)
    onReady(store)
  })
  return h('div', { class: 'screen setup' },
    h('div', { class: 'content' },
      h('h1', null, 'Can\'t open your data'),
      h('p', null, `Folder: ${folder.name}`),
      h('p', { class: 'banner error' }, error.message),
      h('p', null, 'Nothing was changed in the folder.'),
      h('div', { class: 'stack' },
        h('button', { class: 'primary', onclick: () => retry(folder) }, 'Try again'),
        h('button', { onclick: async () => { const f = await app.platform.pick(); if (f) await retry(f) } }, 'Choose another folder'),
      ),
    ),
  )
}

async function changeFolder() {
  const store = app.store
  const target = await app.platform.pick()
  if (!target) return
  if (target.name === store.folder.name && !(await confirmDialog('Same folder?', `"${target.name}" looks like the current folder. Continue anyway?`))) return
  await attempt('Changing the folder', async () => {
    if (!(await hasData(target))) {
      await store.moveTo(target)
      await app.platform.setCurrent(target)
      await alertDialog('Folder changed', `Your data and backups were copied to "${target.name}". The old folder was left as it is.`)
      return
    }
    const choice = await choiceDialog('The folder already has data', `"${target.name}" already contains Gym Tracker data.`, [
      { key: 'use', label: 'Use the data in the folder', class: 'primary' },
      { key: 'replace', label: 'Replace it with my current data', class: 'danger-outline' },
    ])
    if (choice === 'use') {
      const next = await store.useDataIn(target)
      await app.platform.setCurrent(target)
      app.setStore(next)
    } else if (choice === 'replace') {
      if (!(await confirmDialog('Replace the folder\'s data?', 'Its current data is saved as a backup in that folder first.', 'Replace', true))) return
      await store.replaceIn(target)
      await app.platform.setCurrent(target)
    }
  })
}

/** Confirms and replaces all data with [incoming] (import, restore). */
async function replaceWith(what: string, incoming: Incoming) {
  const ok = await confirmDialog(`${what}?`, h('div', null,
    h('p', null, `This replaces all your data with: ${describe(incoming.summary)}.`),
    h('p', null, `Your current data (${describe(summary(app.store.data))}) is saved as a backup first.`),
  ), what, true)
  if (ok) await attempt(what, () => app.store.replaceAll(incoming))
}

async function restore() {
  const names = await listBackups(app.store.folder)
  if (!names.length) return alertDialog('Restore', 'There are no backups in this folder yet.')
  const name = await choiceDialog('Restore a backup', null, names.map((n) => {
    const t = backupTime(n)
    return { key: n, label: t ? `${formatDate(t.toISOString())} ${formatTime(t.toISOString())}` : n }
  }))
  if (!name) return
  let incoming: Incoming
  try {
    incoming = await app.store.readBackup(name)
  } catch (e) {
    return alertDialog('Restore', `This backup can't be used: ${(e as Error).message}`)
  }
  await replaceWith('Restore', incoming)
}

async function importFile() {
  const text = await app.platform.openFile()
  if (text === null) return
  let incoming: Incoming
  try {
    incoming = parseIncoming(text)
  } catch (e) {
    return alertDialog('Import', `This file can't be imported: ${(e as Error).message}`)
  }
  await replaceWith('Import', incoming)
}

async function deleteAll() {
  const ok = await new Promise<{ alsoBackups: boolean } | null>((resolve) => {
    const d = h('dialog', { class: 'dialog' }) as HTMLDialogElement
    const close = (v: { alsoBackups: boolean } | null) => { d.close(); d.remove(); resolve(v) }
    const del = h('button', { class: 'danger', disabled: true }, 'Delete') as HTMLButtonElement
    const typed = h('input', { type: 'text', placeholder: 'DELETE', 'aria-label': 'Type DELETE to confirm', autocapitalize: 'characters', oninput: () => { del.disabled = typed.value !== 'DELETE' } }) as HTMLInputElement
    const backups = h('input', { type: 'checkbox' }) as HTMLInputElement
    del.onclick = () => close({ alsoBackups: backups.checked })
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(null) })
    d.append(
      h('h2', null, 'Delete all data?'),
      h('p', null, `This deletes all exercises, session types and sessions (${describe(summary(app.store.data))}). Settings and the folder stay.`),
      h('label', { class: 'toggle' }, backups, ' Also delete backups'),
      h('p', { class: 'muted small' }, 'If backups are kept, a final backup is made first.'),
      h('label', { class: 'field' }, 'Type DELETE to confirm', typed),
      h('div', { class: 'actions' }, h('button', { onclick: () => close(null) }, 'Cancel'), del),
    )
    document.body.append(d)
    d.showModal()
  })
  if (ok) await attempt('Deleting', () => app.store.deleteAll(ok.alsoBackups))
}

export function settingsScreen(): HTMLElement {
  const store = app.store
  const st = store.data.settings
  return screen('Settings', '#/',
    h('section', { class: 'card' },
      h('h2', null, 'Data folder'),
      h('p', null, h('strong', null, store.folder.name)),
      h('p', { class: 'muted small' }, 'All data is stored here as JSON files. Back it up or sync it with any tool.'),
      h('button', { onclick: changeFolder }, '📁 Change folder…'),
    ),
    h('section', { class: 'card' },
      h('h2', null, 'Auto-end sessions after (hours without changes)'),
      stepper(String(st.autoEndHours), (dir) => {
        store.setSettings({ ...store.data.settings, autoEndHours: Math.min(48, Math.max(1, store.data.settings.autoEndHours + dir)) })
        return String(store.data.settings.autoEndHours)
      }, 'Auto-end hours'),
      h('h2', null, 'Backups to keep'),
      stepper(String(st.backupsToKeep), (dir) => {
        const cur = store.data.settings.backupsToKeep
        const step = (dir > 0 ? cur >= 10 : cur > 10) ? 5 : 1
        store.setSettings({ ...store.data.settings, backupsToKeep: Math.min(1000, Math.max(1, cur + dir * step)) })
        return String(store.data.settings.backupsToKeep)
      }, 'Backups to keep'),
    ),
    h('section', { class: 'card' },
      h('h2', null, 'Backups'),
      h('p', { class: 'muted small' }, 'A backup is made automatically when a session ends and before import, restore or delete.'),
      h('div', { class: 'stack' },
        h('button', { onclick: () => attempt('Back up', async () => {
          const name = await store.snapshot()
          await alertDialog('Backed up', `Saved backups/${name}`)
        }) }, '💾 Back up now'),
        h('button', { onclick: restore }, '♻️ Restore from backup…'),
        h('button', { onclick: () => attempt('Export', () => app.platform.saveFile(`gymtracker-${stamp(new Date()).slice(0, 8)}.json`, store.exportText())) }, '📤 Export to file…'),
        h('button', { onclick: importFile }, '📥 Import from file…'),
      ),
    ),
    h('section', { class: 'card' },
      h('h2', null, 'Danger zone'),
      h('button', { class: 'danger-outline', onclick: deleteAll }, '🗑️ Delete all data…'),
    ),
  )
}
