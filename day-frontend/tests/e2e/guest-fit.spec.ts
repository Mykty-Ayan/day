/**
 * Every guest page on narrow phones, in each of its languages: no word leaves its tile, button or
 * card, and the page does not move sideways. The first guests opened the pages on a 360px Android
 * and saw «Кондиционер» past its tile (26 Dec 2026); the longest real words stand in the answers.
 */

import { test, expect, type Page } from '@playwright/test'
import { dayFrom, GUEST_CODE, panelAnswer, stubGuestPages } from '../fixtures/guest-pages'
import { fakeTelegram, stay, stubGuestApp } from '../fixtures/guest-cabinet'
import { sidewaysScroll, wordsPastTheirBox } from '../fixtures/screen-checks'

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true })
test.skip(({ browserName }) => browserName !== 'chromium', "Android's letters (Roboto) are the wide ones")

const LANGUAGES = ['ru', 'kz', 'en', 'uz', 'tr', 'de', 'zh', 'ko', 'ar']

async function expectFits(page: Page, what: string) {
  // 280: a 360px phone with the page enlarged to 130%, for eyes that need it.
  for (const width of [280, 320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await page.waitForTimeout(100)
    expect.soft(await wordsPastTheirBox(page), `${what} at ${width}px`).toEqual([])
    expect.soft(await sidewaysScroll(page), `${what} at ${width}px`).toBeNull()
  }
}

for (const language of LANGUAGES) {
  test(`a flat, its dates and booking fit a narrow phone: ${language}`, async ({ page }) => {
    await stubGuestPages(page, { language })
    await page.goto('/altyn/ab12cd3')
    // All the amenities, not the first six.
    await page.locator('section > ul + button').click()
    await expectFits(page, 'the flat')
    await page.goto(`/altyn/ab12cd3?in=${dayFrom(3)}&out=${dayFrom(17)}&guests=4`)
    await page.getByTestId('bar-total').waitFor()
    await expectFits(page, 'the flat with dates')
    await page.locator('.z-sticky button').last().click()
    // With the house rules open.
    await page.getByRole('dialog').locator('summary').click()
    await expectFits(page, 'the booking window')
  })

  test(`a company's site, the catalogue and a personal link fit a narrow phone: ${language}`, async ({ page }) => {
    await stubGuestPages(page, { language })
    for (const path of ['/altyn', '/', '/o/offercode']) {
      await page.goto(path)
      await page.getByRole('heading', { level: 1 }).waitFor()
      await page.locator('h3, article').first().waitFor()
      await expectFits(page, path)
    }
  })
}

// The booking page is written in three languages.
for (const language of ['ru', 'kz', 'en']) {
  test(`a guest's booking page fits a narrow phone on every stage: ${language}`, async ({ page }) => {
    const unpaid = panelAnswer(1, { access: null, booking: { ...panelAnswer(1).booking, paid: 100000, remaining: 3650000, orders_due: 125000 } })
    for (const [stage, panel] of Object.entries({ arrival: panelAnswer(0), 'before the payment': unpaid, 'in the flat': panelAnswer(-1), leaving: panelAnswer(-3), closed: panelAnswer(-4, { closed: true }) })) {
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await stubGuestPages(page, { language, panel })
      await page.goto(`/g/${GUEST_CODE}`)
      await page.getByRole('heading', { level: 1 }).waitFor()
      const tabs = page.getByRole('tab')
      for (let n = 0; n < Math.max(1, await tabs.count()); n += 1) {
        if (await tabs.count()) await tabs.nth(n).click()
        await expectFits(page, `${stage}, tab ${n + 1}`)
      }
    }
  })
}

for (const language of ['ru', 'kz', 'en']) {
  test(`the page for hosts and the guest's cabinet fit a narrow phone: ${language}`, async ({ page }) => {
    await stubGuestPages(page, { language })
    await page.goto('/host')
    await page.getByRole('heading', { level: 1 }).waitFor()
    await expectFits(page, '/host')
    await fakeTelegram(page, { saved: language })
    const title = 'Четырёхкомнатная с панорамными окнами у Ботанического сада'
    await stubGuestApp(page, { upcoming: [stay({ title, total_price: 17500000, left_to_pay: 16250000, state: 'waiting_deposit' })], past: [stay({ title, state: 'past' })] })
    for (const path of ['/me', '/me/friends', '/me/profile']) {
      await page.goto(path)
      await page.getByRole('heading', { level: 1 }).waitFor()
      await expectFits(page, path)
    }
  })
}
