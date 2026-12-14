// UI flows against the browser build with a fake folder (kept in localStorage). Checks what ends up in the files.

import { expect, test, type Page } from '@playwright/test'

/** The fake folder's files, parsed. */
async function files(page: Page, folder = 'GymTracker'): Promise<Record<string, any>> {
  const raw = await page.evaluate((k) => localStorage.getItem(k), `gym-folder:${folder}`)
  const out: Record<string, any> = {}
  for (const [path, text] of Object.entries(JSON.parse(raw ?? '{}') as Record<string, string>)) out[path] = path.endsWith('.json') ? JSON.parse(text) : text
  return out
}

/** Waits until the debounced/queued writes have landed. */
const settle = (page: Page) => page.waitForTimeout(600)

async function chooseFolder(page: Page, name = 'GymTracker') {
  await page.getByRole('button', { name: 'Choose folder' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill(name)
  await page.getByRole('button', { name: 'Use folder' }).click()
}

async function addExercise(page: Page, name: string) {
  await page.getByRole('button', { name: '➕ Add exercise' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill(name)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
}

test('an exercise with neither weight nor reps only counts sets', async ({ page }) => {
  await page.goto('/')
  await chooseFolder(page)
  await page.getByRole('button', { name: 'Exercises' }).click()
  await addExercise(page, 'Squat')
  await addExercise(page, 'Plank')
  await addExercise(page, 'Row')
  await page.getByRole('button', { name: /Plank/ }).click()
  await page.getByRole('checkbox', { name: 'Weight' }).uncheck()
  await page.getByRole('checkbox', { name: 'Reps' }).uncheck()
  await expect(page.getByRole('checkbox', { name: 'Reps' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('button', { name: /Plank/ })).toContainText('sets only')
  await page.getByRole('button', { name: 'Back' }).click()

  await page.getByRole('button', { name: 'Session types' }).click()
  await page.getByRole('button', { name: '➕ Add session type' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('Legs')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  for (const n of ['Squat', 'Plank', 'Row']) await page.getByRole('checkbox', { name: n }).check()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: 'Legs', exact: true }).click()

  // Skip and put back: it returns to its place, not the end.
  await page.getByRole('listitem').filter({ hasText: 'Squat' }).getByRole('button', { name: 'Skip' }).click()
  await page.getByText('Skipped (1)').click()
  await page.getByRole('button', { name: 'Put back' }).click()
  await expect(page.locator('.exercises .name')).toHaveText(['Squat', 'Plank', 'Row'])

  await page.getByRole('button', { name: /Plank/ }).click()
  await expect(page.getByText('Weight (kg)')).toHaveCount(0)
  await page.getByRole('button', { name: 'Sets minus' }).click()
  await page.getByRole('button', { name: 'Sets minus' }).click()
  await page.getByRole('button', { name: 'Sets minus' }).click() // stays at 1
  await expect(page.locator('.set-count .value')).toHaveText('1')
  await page.getByRole('button', { name: 'Sets plus' }).click()
  await page.screenshot({ path: 'test-results/screens/light-3b-log-sets-only.png', fullPage: true })
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('listitem').filter({ hasText: 'Plank' })).toContainText('2 sets')
  await settle(page)
  const f = await files(page)
  const month = Object.keys(f).find((p) => /^sessions\/\d{4}-\d{2}\.json$/.test(p))!
  expect(f[month].sessions[0].entries[0].sets).toEqual([{}, {}])
})

test('first launch: choose a folder, set up, log a session, skip, end', async ({ page }) => {
  await page.goto('/')
  await chooseFolder(page)
  await expect(page.getByRole('heading', { name: 'Gym Tracker' })).toBeVisible()
  await expect(page.getByText('Add some exercises')).toBeVisible()
  expect(await files(page)).toEqual({}) // nothing written until there is something to write

  await page.getByRole('button', { name: 'Exercises' }).click()
  await addExercise(page, 'Bench press')
  await addExercise(page, 'Dips')
  await page.getByRole('button', { name: /Dips/ }).click()
  await page.getByRole('checkbox', { name: 'Weight' }).uncheck()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: 'Back' }).click()

  await page.getByRole('button', { name: 'Session types' }).click()
  await page.getByRole('button', { name: '➕ Add session type' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('Push')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Bench press' }).check()
  await page.getByRole('checkbox', { name: 'Dips' }).check()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: 'Back' }).click()

  // Start and log Bench press: 15 kg (one + from the default 12.5) for set 1, 11 reps on set 2.
  await page.getByRole('button', { name: 'Push', exact: true }).click()
  await page.getByRole('button', { name: /Bench press/ }).click()
  await expect(page.getByText('No previous run.')).toBeVisible()
  await expect(page.locator('.stepper.suggested')).toHaveCount(6) // prefilled values are grey
  await page.getByRole('button', { name: 'Set 1 weight plus' }).click()
  await page.getByRole('button', { name: 'Set 2 reps plus' }).click()
  await expect(page.locator('.stepper.suggested')).toHaveCount(4)
  await page.getByRole('button', { name: 'Back' }).click() // changed but not done: in progress
  await expect(page.getByText('0/2 done')).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Bench press' })).toContainText('in progress')
  // Skipping a logged exercise asks first; cancel keeps it.
  await page.getByRole('listitem').filter({ hasText: 'Bench press' }).getByRole('button', { name: 'Skip' }).click()
  await expect(page.getByRole('dialog')).toContainText('already has data')
  await page.getByRole('button', { name: 'Cancel' }).click()

  await page.getByRole('button', { name: /Bench press/ }).click()
  await expect(page.locator('.stepper.suggested')).toHaveCount(4) // still remembered
  await page.getByRole('button', { name: '🟰 Keep' }).click()
  await page.getByPlaceholder('How did it go?').fill('ok')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('1/2 done')).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Bench press' }).getByRole('button', { name: 'Skip' })).toBeDisabled() // done: no skip

  await page.getByRole('button', { name: /Dips/ }).click()
  await expect(page.getByText('Weight (kg)')).toHaveCount(0) // Dips doesn't track weight
  await page.getByRole('button', { name: 'Back' }).click() // leaving without changes doesn't log it
  await expect(page.getByRole('listitem').filter({ hasText: 'Dips' })).toContainText('not started')

  await page.getByRole('listitem').filter({ hasText: 'Dips' }).getByRole('button', { name: 'Skip' }).click()
  await expect(page.getByText('Skipped (1)')).toBeVisible()

  await page.getByRole('button', { name: 'End session' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'End session' }).click()
  await expect(page.getByRole('heading', { name: 'Start a session' })).toBeVisible()
  await settle(page)

  const f = await files(page)
  const month = Object.keys(f).find((p) => /^sessions\/\d{4}-\d{2}\.json$/.test(p))!
  const [s] = f[month].sessions
  const bench = f['exercises.json'].exercises.find((e: any) => e.name === 'Bench press')
  const dips = f['exercises.json'].exercises.find((e: any) => e.name === 'Dips')
  expect(dips).toMatchObject({ trackWeight: false, trackReps: true })
  expect(s).toMatchObject({ endedBy: 'manual', selected: [bench.id], skipped: [dips.id] })
  expect(s.entries).toEqual([{
    exerciseId: bench.id,
    sets: [{ weight: 15, reps: 10 }, { weight: 12.5, reps: 11 }, { weight: 12.5, reps: 10 }],
    verdict: 'keep',
    note: 'ok',
    done: true,
  }])
  expect(Object.keys(f).filter((p) => p.startsWith('backups/'))).toHaveLength(1) // snapshot on end
  expect(f['session-types.json'].sessionTypes[0]).toMatchObject({ name: 'Push', exerciseIds: [bench.id, dips.id] })

  // Next session: prefilled from last time.
  await page.getByRole('button', { name: 'Push', exact: true }).click()
  await page.getByRole('button', { name: /Bench press/ }).click()
  await expect(page.locator('.prev .sets-line')).toHaveText('15\u00a0kg\u00a0×\u00a010\u2002|\u200212.5\u00a0kg\u00a0×\u00a011\u2002|\u200212.5\u00a0kg\u00a0×\u00a010')
  await expect(page.locator('.set .value').first()).toHaveText('15')
  await expect(page.locator('.set .stepper').first()).toHaveClass(/suggested/)
  await page.locator('.set .value').first().click() // tapping confirms the value without changing it
  await expect(page.locator('.set .stepper').first()).not.toHaveClass(/suggested/)
  await expect(page.locator('.set .value').first()).toHaveText('15')
  await expect(page.locator('input, textarea').filter({ visible: true })).toHaveCount(2) // only the two notes: no keyboard for values
})

test('session types: reorder exercises; sessions start in that order', async ({ page }) => {
  await page.goto('/?demo')
  await page.getByRole('button', { name: 'Session types' }).click()
  await page.getByRole('button', { name: /Legs/ }).click()
  const order = () => page.locator('.ordered li').allInnerTexts().then((xs) => xs.map((x) => x.replace(/\s+/g, ' ').replace(/[⬆⬇\uFE0F]/g, '').trim()))
  expect(await order()).toEqual(['1. Squat', '2. Romanian deadlift', '3. Calf raises'])
  await page.getByRole('button', { name: 'Move Calf raises up' }).click()
  await page.getByRole('button', { name: 'Move Calf raises up' }).click()
  await expect(page.getByRole('button', { name: 'Move Calf raises up' })).toBeDisabled()
  expect(await order()).toEqual(['1. Calf raises', '2. Squat', '3. Romanian deadlift'])
  await page.getByRole('checkbox', { name: 'Bench press' }).check() // adds at the end
  expect((await order())[3]).toBe('4. Bench press')
  await page.screenshot({ path: 'test-results/screens/light-8b-type-reordered.png', fullPage: true })
  await page.getByRole('checkbox', { name: /Squat/ }).uncheck()
  await settle(page)
  const f = await files(page, 'Demo')
  const name = (id: string) => f['exercises.json'].exercises.find((e: any) => e.id === id).name
  expect(f['session-types.json'].sessionTypes.find((t: any) => t.name === 'Legs').exerciseIds.map(name)).toEqual(['Calf raises', 'Romanian deadlift', 'Bench press'])

  await page.goto('/')
  await page.getByRole('button', { name: 'Legs', exact: true }).click()
  await expect(page.locator('.exercises .name')).toHaveText(['Calf raises', 'Romanian deadlift', 'Bench press'])
})

test('log changes are saved after a delay, at once on leaving or when the app goes to the background', async ({ page }) => {
  await page.goto('/?demo')
  await page.getByRole('button', { name: 'Push', exact: true }).click()
  const entries = async () => {
    const f = await files(page, 'Demo')
    return Object.values(f).flatMap((m: any) => m.sessions ?? []).find((s: any) => s.end === null)?.entries ?? []
  }
  await page.getByRole('button', { name: /Bench press/ }).click()
  await page.getByRole('button', { name: 'Set 1 reps plus' }).click()
  await settle(page)
  expect(await entries()).toEqual([]) // not yet
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await settle(page)
  expect(await entries()).toMatchObject([{ done: false }])
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })

  await page.getByRole('button', { name: 'Set 2 reps plus' }).click()
  await page.getByRole('button', { name: 'Back' }).click() // leaving saves
  await settle(page)
  expect((await entries())[0].sets[1].reps).toBe(10) // prefilled 9, +1

  await page.getByRole('button', { name: /Overhead press/ }).click()
  await page.getByRole('button', { name: '🟰 Keep' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await settle(page)
  expect(await entries()).toMatchObject([{ done: false }, { verdict: 'keep', done: true }])
})

test('progress: tapping a history row or a dot selects that session everywhere', async ({ page }) => {
  await page.goto('/?demo')
  await page.getByRole('button', { name: 'Exercises' }).click()
  await page.getByRole('button', { name: /Bench press/ }).click()
  await page.getByRole('button', { name: 'Progress' }).click()
  await expect(page.locator('.dot.selected')).toHaveCount(0)
  await page.locator('.history > li').nth(2).click() // newest first: the 3rd from the end
  await expect(page.locator('.history > li.selected')).toHaveCount(1)
  await expect(page.locator('.dot.selected')).toHaveCount(2) // weight and reps
  await expect(page.locator('.dot.selected').first()).toHaveAttribute('data-i', '7')
  await page.locator('.hit').first().click()
  await expect(page.locator('.history > li').last()).toHaveClass(/selected/)
  await expect(page.locator('.history > li.selected')).toHaveCount(1)
  // The date labels never overlap.
  const boxes = await page.locator('.chart').first().locator('text[text-anchor]').evaluateAll((ts) =>
    ts.filter((t) => t.getAttribute('y') === ts[ts.length - 1].getAttribute('y')).map((t) => { const b = (t as SVGTextElement).getBBox(); return { x: b.x, width: b.width } }))
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].x + boxes[i - 1].width)
})

test('reloading with an open session goes straight back into it', async ({ page }) => {
  await page.goto('/?demo')
  await page.getByRole('button', { name: 'Legs', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Legs', exact: true })).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Legs', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('heading', { name: 'Session in progress' })).toBeVisible()
})

test('settings: delete all data needs DELETE typed', async ({ page }) => {
  await page.goto('/?demo')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Delete all data…' }).click()
  const dialog = page.getByRole('dialog')
  const del = dialog.getByRole('button', { name: 'Delete', exact: true })
  await expect(del).toBeDisabled()
  await dialog.getByRole('textbox').fill('delete')
  await expect(del).toBeDisabled()
  await dialog.getByRole('textbox').fill('DELETE')
  await expect(del).toBeEnabled()
  await del.click()
  await settle(page)
  const f = await files(page, 'Demo')
  expect(f['exercises.json'].exercises).toEqual([])
  expect(Object.keys(f).filter((p) => p.startsWith('sessions/'))).toEqual([])
  expect(Object.keys(f).filter((p) => p.startsWith('backups/'))).toHaveLength(1) // final snapshot, backups kept
})

test('changing to an empty folder copies everything', async ({ page }) => {
  await page.goto('/?demo')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Change folder…' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('Synced')
  await page.getByRole('button', { name: 'Use folder' }).click()
  await expect(page.getByRole('dialog')).toContainText('copied to "Synced"')
  await page.getByRole('button', { name: 'OK' }).click()
  await expect(page.getByText('Synced', { exact: true })).toBeVisible()
  const [a, b] = [await files(page, 'Demo'), await files(page, 'Synced')]
  expect(b).toMatchObject(a) // plus settings.json, which the demo folder doesn't have yet
})

test('a failing folder shows an error, keeps the change and saves it on retry', async ({ page }) => {
  await page.goto('/?demo')
  await page.getByRole('button', { name: 'Exercises' }).click()
  await page.evaluate(() => { (window as any).gym.store.folder.faults.failWrite = /exercises/ })
  await addExercise(page, 'Lunges')
  await expect(page.getByRole('alert')).toContainText("Couldn't save")
  await expect(page.getByRole('button', { name: /Lunges/ })).toBeVisible()
  expect((await files(page, 'Demo'))['exercises.json'].exercises.map((e: any) => e.name)).not.toContain('Lunges')
  await page.screenshot({ path: 'test-results/screens/light-10-save-error.png' })

  await page.evaluate(() => { (window as any).gym.store.folder.faults.failWrite = undefined })
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect((await files(page, 'Demo'))['exercises.json'].exercises.map((e: any) => e.name)).toContain('Lunges')
})

test('abort the open session and delete a finished one, both after confirming', async ({ page }) => {
  await page.goto('/?demo')
  const count = async () => Object.entries(await files(page, 'Demo')).filter(([p]) => p.startsWith('sessions/')).reduce((n, [, f]) => n + f.sessions.length, 0)
  await settle(page)
  const before = await count()

  await page.getByRole('button', { name: 'Legs', exact: true }).click()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.screenshot({ path: 'test-results/screens/light-1d-home-open-session.png' })
  await page.getByRole('button', { name: '🗑️ Abort' }).click()
  await expect(page.getByRole('dialog')).toContainText('Abort session?')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('heading', { name: 'Session in progress' })).toBeVisible()
  await page.getByRole('button', { name: '🗑️ Abort' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Abort session' }).click()
  await expect(page.getByRole('heading', { name: 'Start a session' })).toBeVisible()
  await settle(page)
  expect(await count()).toBe(before)

  await page.getByText(/Recent sessions/).click()
  const first = page.locator('.recent .list > li').first()
  await first.locator('summary').click()
  await page.screenshot({ path: 'test-results/screens/light-1c-recent-delete.png', fullPage: true })
  await first.getByRole('button', { name: '🗑️ Delete session' }).click()
  await expect(page.getByRole('dialog')).toContainText('Delete session?')
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await settle(page)
  expect(await count()).toBe(before - 1)
})
