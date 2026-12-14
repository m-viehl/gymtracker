// Screenshots of every screen with demo data, light and dark, in test-results/screens/ (look at them after UI changes).

import { expect, test, type Page } from '@playwright/test'

const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true })

for (const scheme of ['light', 'dark'] as const) {
  test(`tour (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto('/?demo')
    await expect(page.getByRole('heading', { name: 'Gym Tracker' })).toBeVisible()
    await shot(page, `${scheme}-1-home`)
    await page.locator('.trained').first().click()
    await expect(page.locator('.day-detail > li')).toHaveCount(1)
    await page.getByText(/Recent sessions/).click()
    await shot(page, `${scheme}-1b-home-day`)

    await page.getByRole('button', { name: 'Push', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Push', exact: true })).toBeVisible()
    await shot(page, `${scheme}-2-session`)

    await page.getByRole('button', { name: /Bench press/ }).click()
    await page.getByRole('button', { name: 'Set 1 weight plus' }).click()
    await shot(page, `${scheme}-3-log`)

    await page.getByRole('button', { name: 'Progress' }).click()
    await shot(page, `${scheme}-4-progress`)
    await page.locator('.history > li').nth(3).click()
    await shot(page, `${scheme}-4b-progress-selected`)
    await page.locator('.dot.current + .hit').first().click()
    await page.locator('.chart').first().screenshot({ path: `test-results/screens/${scheme}-4c-chart-current-selected.png` })

    await page.goto('/#/session')
    await expect(page.getByText('in progress')).toBeVisible()
    await shot(page, `${scheme}-2b-session-in-progress`)

    await page.goto('/#/exercises')
    await shot(page, `${scheme}-5-exercises`)
    await page.getByRole('button', { name: /Squat/ }).click()
    await shot(page, `${scheme}-6-exercise`)

    await page.goto('/#/types')
    await shot(page, `${scheme}-7-types`)
    await page.getByRole('button', { name: /Legs/ }).click()
    await shot(page, `${scheme}-8-type`)

    await page.goto('/#/settings')
    await shot(page, `${scheme}-9-settings`)
  })
}

test('first launch', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Choose folder' })).toBeVisible()
  await shot(page, 'light-0-setup')
})
