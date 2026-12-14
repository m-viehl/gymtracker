// Boot, hash router, Android back button and resume.

import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { browserPlatform, nativePlatform } from './folder'
import { openSession } from './rules'
import { exerciseScreen, exercisesScreen } from './screen-exercises'
import { homeScreen } from './screen-home'
import { logScreen } from './screen-log'
import { progressScreen } from './screen-progress'
import { sessionScreen } from './screen-session'
import { loadErrorScreen, settingsScreen, setupScreen } from './screen-settings'
import { typeScreen, typesScreen } from './screen-types'
import { Store } from './store'
import { alertDialog, app, back, flushScreen, go, h, leaveScreen, promptDialog } from './ui'
import './style.css'

const root = document.getElementById('app')!
const native = Capacitor.isNativePlatform()

function route(): HTMLElement {
  const [, name = '', arg = ''] = location.hash.split('/') // "#/log/<id>" -> ["#", "log", "<id>"]
  const id = decodeURIComponent(arg)
  switch (name) {
    case 'session': return sessionScreen()
    case 'log': return logScreen(id)
    case 'exercises': return exercisesScreen()
    case 'exercise': return exerciseScreen(id)
    case 'progress': return progressScreen(id)
    case 'types': return typesScreen()
    case 'type': return typeScreen(id)
    case 'settings': return settingsScreen()
    default: return homeScreen()
  }
}

function render(keepScroll: boolean) {
  if (!app.store) return
  const y = window.scrollY
  leaveScreen() // saves the old screen's pending changes before the new one reads the data
  root.replaceChildren(route())
  window.scrollTo(0, keepScroll ? y : 0)
}

app.refresh = () => render(true)
app.show = () => render(false)
app.setStore = (s: Store) => {
  app.store = s
  s.onStatus = app.refresh
  s.onBusy = showSaving
  app.refresh()
}

async function start(store: Store) {
  app.setStore(store)
  store.autoEnd()
  if (openSession(store.data) && ['', '#', '#/'].includes(location.hash)) go('#/session')
  else app.show()
  if (store.warnings.length) await alertDialog('Some files needed repair', h('ul', null, store.warnings.map((w) => h('li', null, w))))
}

async function boot() {
  app.platform = native ? nativePlatform : browserPlatform(() => promptDialog('Choose folder (browser preview: a fake folder kept in this browser)', 'GymTracker', 'Use folder'))
  if (!native && new URLSearchParams(location.search).has('demo')) {
    const { seedDemo } = await import('./demo')
    await seedDemo()
    history.replaceState(null, '', location.pathname)
  }
  if (!history.state) history.replaceState({ d: 0 }, '', location.hash || '#/')

  const folder = await app.platform.current()
  if (!folder) return void root.replaceChildren(setupScreen(start))
  try {
    await start(await Store.load(folder))
  } catch (e) {
    root.replaceChildren(loadErrorScreen(folder, e as Error, start))
  }
}

window.addEventListener('popstate', () => app.show())

function resumed() {
  if (app.store?.autoEnd()) app.refresh()
}

// A small "Saving…" hint while the write queue works. Shown only if it takes a moment, so quick saves don't flicker.
const saving = h('div', { class: 'saving', role: 'status', hidden: true }, 'Saving…')
document.body.append(saving)
let savingTimer: ReturnType<typeof setTimeout> | undefined
function showSaving(busy: boolean) {
  clearTimeout(savingTimer)
  if (busy) savingTimer = setTimeout(() => { saving.hidden = false }, 400)
  else saving.hidden = true
}

if (native) {
  void App.addListener('backButton', () => {
    const dialog = document.querySelector('dialog[open]')
    if (dialog) dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    else if (!back()) void App.exitApp()
  })
  void App.addListener('resume', resumed)
  void App.addListener('pause', flushScreen)
} else {
  // Browser preview: lets UI tests reach the store (e.g. to inject folder faults).
  ;(window as unknown as { gym: typeof app }).gym = app
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumed() })
}
// Screen locked or app left: save pending changes right away; Android freezes a background app after a few seconds.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushScreen() })

void boot()
