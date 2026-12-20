/**
 * Day's admin, «Анонсы»: write, try on yourself, send to everyone. A staff user cannot be registered,
 * so /auth/me, /public/config and /day/announcements* are answered here by a small stateful server;
 * what the real one does is tested in pytest (tests/test_announcements_api.py).
 */

import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { strayScrolls, sidewaysScroll } from '../fixtures/screen-checks'

const EN = JSON.parse(readFileSync(new URL('../../src/locales/en/translation.json', import.meta.url), 'utf8')).admin.announcements
const ERRORS = EN.errors as Record<string, string>

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const JPEG = { name: 'winter.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not really a picture') }
const TEXT = 'Winter discounts in Almaty\nFrom 10 to 31 January 15% off for 3 nights and more.'

const me = (extra: object = {}) => ({
  id: 'staff', email: 'staff@daiynsolutions.com', company_id: 'day', role: 'owner', is_active: true,
  two_factor_enabled: true, telegram_linked: true, company_name: 'Day', is_day_staff: true, ...extra,
})

const TARGETS = [
  { company_id: 'c-altyn', title: 'Altyn Home', slug: 'altyn-home', promo_codes: [{ id: 'p-zima', code: 'ZIMA15', discount_percent: '15.00', discount_fixed: null }] },
  { company_id: 'c-nur', title: 'Nur Residence', slug: 'nur-residence', promo_codes: [] },
]

const DAY_CODES = [
  { id: 'd-ng', code: 'NEWYEAR10', discount_percent: '10.00', discount_fixed: null },
  { id: 'd-500', code: 'WELCOME', discount_percent: null, discount_fixed: '5000.00' },
]

type Reply = { status: number; json?: unknown }
type Draft = {
  text: string; button_kind: string; button_label: string | null; host_company_id: string | null; promo_code_id: string | null
  status: 'draft' | 'sending' | 'sent'; tested_at: string | null; photo: boolean
  recipients: number; sent: number; waiting: number; failed: number
}
type Past = { id: string; title: string; status: 'sending' | 'sent'; sent_at: string; recipients: number; sent: number; waiting: number; failed: number }

/** A server of one draft and a few past announcements; `calls` is every request it got, in order. */
class Announcements {
  audience = 124
  dayCodes = DAY_CODES
  saveReply: Reply | null = null
  draft: Draft | null = null
  past: Past[] = []
  calls: string[] = []
  /** The Content-Type of every photo upload: the server reads a file only from a multipart body. */
  photoTypes: string[] = []
  bodies: { path: string; body: unknown }[] = []
  lists = 0
  testReply: Reply | null = null
  sendReplies: Reply[] = []
  sendDelay = 0

  private detail(d: Draft, id = 'a1') {
    const title = d.text.split('\n')[0]
    const limit = d.photo ? 1024 : 4096
    return {
      id, title, status: d.status, tested_at: d.tested_at, created_at: '2026-12-20T10:00:00', sent_at: d.status === 'draft' ? null : '2026-12-20T11:05:00',
      recipients: d.recipients, sent: d.sent, waiting: d.waiting, failed: d.failed,
      text: d.text, photo_url: d.photo ? PIXEL : null, button_kind: d.button_kind, button_label: d.button_label,
      host_company_id: d.host_company_id, promo_code_id: d.promo_code_id,
      audience: d.status === 'draft' ? this.audience : null, length: d.text.length + 30, limit,
    }
  }

  private item(d: Draft, id = 'a1') {
    const { text, photo_url, button_kind, button_label, host_company_id, promo_code_id, audience, length, limit, ...item } = this.detail(d, id)
    void [text, photo_url, button_kind, button_label, host_company_id, promo_code_id, audience, length, limit]
    return item
  }

  /** What the list says now: the open draft first, then the past ones. */
  listing() {
    return [...(this.draft ? [this.item(this.draft)] : []), ...this.past.map((p) => ({ ...p, tested_at: null, created_at: p.sent_at }))]
  }

  /** The sending one is done: everyone was reached but seven. */
  finish() {
    const sending = this.past.find((p) => p.status === 'sending')
    if (sending) Object.assign(sending, { status: 'sent', sent: sending.recipients - 7, waiting: 0, failed: 7 })
  }

  async install(page: Page) {
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: me() }))
    await page.route('**/api/v1/public/config', (route) => route.fulfill({ json: { guest_bot: 'day_guest_bot' } }))
    await page.route('**/api/v1/day/announcements**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname.replace('/api/v1/day/announcements', '') || '/'
      const method = request.method()
      this.calls.push(`${method} ${path}`)
      const body = method === 'POST' || method === 'PATCH' ? request.postDataJSON() : null
      if (body) this.bodies.push({ path: `${method} ${path}`, body })
      const done = (reply: Reply) => route.fulfill({ status: reply.status, json: reply.json })
      const d = this.draft

      if (method === 'GET' && path === '/') {
        this.lists += 1
        return done({ status: 200, json: this.listing() })
      }
      if (method === 'GET' && path === '/day-codes') return done({ status: 200, json: this.dayCodes })
      if (this.saveReply && (method === 'PATCH' || (method === 'POST' && path === '/'))) return done(this.saveReply)
      if (method === 'GET' && path === '/targets') return done({ status: 200, json: TARGETS })
      const past = this.past.find((p) => `/${p.id}` === path)
      if (method === 'GET' && past) {
        const { sent_at, ...rest } = past
        return done({ status: 200, json: {
          ...rest, sent_at, tested_at: null, created_at: sent_at, text: `${past.title}\nThe text as it went out.`, photo_url: null, button_kind: 'catalog',
          button_label: 'View flats', host_company_id: null, promo_code_id: null, audience: null, length: 60, limit: 4096,
        } })
      }
      if (method === 'POST' && path === '/') {
        this.draft = { photo: false, status: 'draft', tested_at: null, recipients: 0, sent: 0, waiting: 0, failed: 0, ...(body as object) } as Draft
        return done({ status: 201, json: this.detail(this.draft) })
      }
      if (!d) return done({ status: 404, json: { detail: 'Not found' } })
      if (method === 'GET' && path === '/a1') return done({ status: 200, json: this.detail(d) })
      if (method === 'PATCH') {
        const changed = JSON.stringify({ ...d, ...(body as object) }) !== JSON.stringify(d)
        Object.assign(d, body, changed ? { tested_at: null } : {})
        return done({ status: 200, json: this.detail(d) })
      }
      if (method === 'PUT' && path === '/a1/photo') this.photoTypes.push(request.headers()['content-type'] ?? '')
      if (method === 'PUT' && path === '/a1/photo') return done({ status: 200, json: this.detail(Object.assign(d, { photo: true, tested_at: null })) })
      if (method === 'DELETE' && path === '/a1/photo') return done({ status: 200, json: this.detail(Object.assign(d, { photo: false, tested_at: null })) })
      if (method === 'DELETE') {
        this.draft = null
        return done({ status: 204 })
      }
      if (method === 'POST' && path === '/a1/test') {
        if (this.testReply) return done(this.testReply)
        d.tested_at = '2026-12-20T11:00:00'
        return done({ status: 200, json: this.detail(d) })
      }
      if (method === 'POST' && path === '/a1/send') {
        if (this.sendDelay) await new Promise((resolve) => setTimeout(resolve, this.sendDelay))
        const reply = this.sendReplies.shift()
        if (reply) return done(reply)
        const expected = (body as { expected: number }).expected
        this.past.unshift({ id: 'a1', title: d.text.split('\n')[0], status: 'sending', sent_at: '2026-12-20T11:05:00', recipients: expected, sent: 96, waiting: expected - 96, failed: 0 })
        this.draft = null
        return done({ status: 200, json: this.detail({ ...d, status: 'sending', recipients: expected }) })
      }
      return done({ status: 404, json: { detail: 'Not found' } })
    })
  }
}

const PAST: Past[] = [
  { id: 'old1', title: 'Discounts for the January weekends', status: 'sent', sent_at: '2026-12-12T12:30:00', recipients: 118, sent: 111, waiting: 0, failed: 7 },
  { id: 'old2', title: 'Happy New Year from Day', status: 'sent', sent_at: '2026-12-03T16:00:00', recipients: 96, sent: 90, waiting: 0, failed: 6 },
]

async function open(page: Page, server = new Announcements(), path = '/admin') {
  await server.install(page)
  await page.goto(path)
  await expect(page.getByRole('heading', { level: 1, name: EN.title })).toBeVisible()
  return server
}

const textBox = (page: Page) => page.getByLabel('Text', { exact: true })
const preview = (page: Page) => page.getByTestId('announcement-preview')
const sendAll = (page: Page) => page.getByRole('button', { name: 'Send to everyone' })

test('write, add a photo, save, test, send: the list moves from sending to sent', async ({ page }) => {
  const server = new Announcements()
  server.past = [...PAST]
  await open(page, server)

  // «Admin» opens on an empty form; the past ones are below, nothing of them in the form.
  await expect(textBox(page)).toHaveValue('')
  await expect(sendAll(page)).toBeDisabled()
  await expect(page.getByText(EN.whyNoText)).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: EN.past })).toBeVisible()

  await textBox(page).fill(TEXT)
  await expect(preview(page).locator('p').first()).toHaveText('Winter discounts in Almaty')
  await expect(preview(page)).toContainText('Stop the news: /stop')
  await expect(page.getByText(/of 4,096/)).toBeVisible()

  // A photo on a form nobody saved: the draft is saved first, then the picture goes.
  await page.locator('input[type=file]').setInputFiles(JPEG)
  await expect(preview(page).locator('img')).toBeVisible()
  expect(server.calls.filter((c) => !c.startsWith('GET'))).toEqual(['POST /', 'PUT /a1/photo'])
  // A body sent as JSON has no file in it: the real server answers 422 «field required».
  expect(server.photoTypes).toEqual([expect.stringMatching(/^multipart\/form-data; boundary=/)])
  await expect(page.getByText(/of 1,024/)).toBeVisible()
  // Saved and not tested: «Send to everyone» waits for the test and says so.
  await expect(sendAll(page)).toBeDisabled()
  await expect(page.getByText(EN.whyTest)).toBeVisible()
  await expect(page.getByTestId('audience')).toContainText('124 guests will get it.')

  // The button: a host's properties, with a code, and its label starts as the guests' words.
  await page.locator('label').filter({ hasText: "A host's properties" }).click()
  await expect(page.getByRole('radio', { name: /A host's properties/ })).toBeChecked()
  await page.getByRole('combobox', { name: 'Host', exact: true }).click()
  await page.getByRole('option', { name: 'Altyn Home' }).click()
  await page.getByRole('combobox', { name: "Host's promo code" }).click()
  await page.getByRole('option', { name: /ZIMA15 · 15/ }).click()
  await expect(page.getByLabel('Button label')).toHaveValue('View flats')
  await expect(preview(page)).toContainText('View flats')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText(EN.saved)).toBeVisible()
  expect(server.bodies.at(-1)).toEqual({
    path: 'PATCH /a1',
    body: { text: TEXT, button_kind: 'host', button_label: 'View flats', host_company_id: 'c-altyn', promo_code_id: 'p-zima' },
  })

  // The test: nothing changed since the save, so it saves nothing first.
  const before = server.calls.length
  await page.getByRole('button', { name: 'Send to myself' }).click()
  await expect(page.getByText(EN.testDone)).toBeVisible()
  expect(server.calls.slice(before).filter((c) => !c.startsWith('GET'))).toEqual(['POST /a1/test'])
  await expect(sendAll(page)).toBeEnabled()

  await sendAll(page).click()
  const dialog = page.getByRole('dialog', { name: 'Send to 124 guests?' })
  await expect(dialog).toContainText('Winter discounts in Almaty')
  await dialog.getByRole('button', { name: 'Send to 124 guests' }).click()
  await expect.poll(() => server.bodies.at(-1)).toEqual({ path: 'POST /a1/send', body: { expected: 124 } })

  // The form is empty again; the new one is first in the list, still sending.
  await expect(page.getByText(EN.sendStarted)).toBeVisible()
  await expect(textBox(page)).toHaveValue('')
  // A row of the table on a wide screen, a card of the list on a phone.
  const row = page.locator('tr, li').filter({ hasText: 'Winter discounts in Almaty' })
  await expect(row).toContainText('Sending')
  await expect(row).toContainText('124')
  await expect(row.getByRole('progressbar')).toBeVisible()

  // The list is read again by itself, and stops when nothing is sending.
  server.finish()
  await expect(row).toContainText('Sent', { timeout: 10_000 })
  await expect(row).toContainText('117')
  await expect(row.getByRole('progressbar')).toHaveCount(0)
  const settled = server.lists
  await page.waitForTimeout(5000)
  expect(server.lists).toBe(settled)
})

test('the newest draft is open on arrival; a sent one opens to read and cannot be edited', async ({ page }) => {
  const server = new Announcements()
  server.past = [...PAST]
  server.draft = {
    text: 'Maslenitsa: flats by the rink\nPancakes.', button_kind: 'catalog', button_label: 'View flats', host_company_id: null, promo_code_id: null,
    status: 'draft', tested_at: null, photo: false, recipients: 0, sent: 0, waiting: 0, failed: 0,
  }
  await open(page, server)
  await expect(textBox(page)).toHaveValue('Maslenitsa: flats by the rink\nPancakes.')
  await expect(page.getByRole('radio', { name: /Day catalogue/ })).toBeChecked()

  await page.getByRole('button', { name: 'Discounts for the January weekends' }).click()
  const sheet = page.getByRole('dialog', { name: /Announcement of/ })
  await expect(sheet).toContainText(EN.viewNote)
  await expect(sheet).toContainText('118')
  await expect(sheet.getByRole('textbox')).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: /Save|Send/ })).toHaveCount(0)
})

const dayPromo = (page: Page) => page.getByRole('combobox', { name: 'Day promo code' })

test('the catalogue button offers a Day code, none by default; a chosen code is saved, and another kind clears it', async ({ page }) => {
  const server = await open(page)
  await textBox(page).fill(TEXT)
  await page.locator('label').filter({ hasText: 'Day catalogue' }).click()
  await expect(dayPromo(page)).toContainText('No promo code')
  await expect(page.getByText(EN.dayPromoHint)).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Host', exact: true })).toHaveCount(0)

  await dayPromo(page).click()
  await expect(page.getByRole('option')).toHaveText(['No promo code', /NEWYEAR10 · 10/, /WELCOME · 5,000/])
  await page.getByRole('option', { name: /NEWYEAR10/ }).click()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText(EN.saved)).toBeVisible()
  expect(server.bodies.at(-1)).toEqual({
    path: 'POST /',
    body: { text: TEXT, button_kind: 'catalog', button_label: 'View flats', host_company_id: null, promo_code_id: 'd-ng' },
  })

  // Another kind of button drops the code; coming back finds none chosen.
  await page.locator('label').filter({ hasText: "A host's properties" }).click()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText(EN.saved)).toBeVisible()
  expect(server.bodies.at(-1)).toEqual({
    path: 'PATCH /a1',
    body: { text: TEXT, button_kind: 'host', button_label: 'View flats', host_company_id: null, promo_code_id: null },
  })
  await page.locator('label').filter({ hasText: 'Day catalogue' }).click()
  await expect(dayPromo(page)).toContainText('No promo code')
})

test('a saved draft opens with its Day code chosen; a code switched off since is shown as such, and the refusal is told', async ({ page }) => {
  const server = new Announcements()
  server.draft = {
    text: 'Winter\nText', button_kind: 'catalog', button_label: 'View flats', host_company_id: null, promo_code_id: 'd-500',
    status: 'draft', tested_at: null, photo: false, recipients: 0, sent: 0, waiting: 0, failed: 0,
  }
  await open(page, server)
  await expect(dayPromo(page)).toContainText('WELCOME · 5,000')

  // The code is off now: the form must not look like «No promo code».
  const gone = new Announcements()
  gone.dayCodes = [DAY_CODES[0]]
  gone.draft = { ...server.draft }
  const again = await page.context().newPage()
  await open(again, gone)
  await expect(dayPromo(again)).toContainText(EN.dayPromoGone)
  gone.saveReply = { status: 422, json: { detail: { code: 'promo_not_valid' } } }
  await textBox(again).fill('Winter\nText, edited')
  await again.getByRole('button', { name: 'Save draft' }).click()
  await expect(again.getByRole('alert')).toContainText(ERRORS.promo_not_valid)
})

test('no Day code works: no empty select, one quiet line', async ({ page }) => {
  const server = new Announcements()
  server.dayCodes = []
  await open(page, server)
  await page.locator('label').filter({ hasText: 'Day catalogue' }).click()
  await expect(dayPromo(page)).toHaveCount(0)
  await expect(page.getByText(EN.noDayCodes)).toBeVisible()
})

test('an edit after the test closes «Send to everyone»; undoing it opens it again', async ({ page }) => {
  const server = await open(page)
  await textBox(page).fill('Winter\nText')
  await page.getByRole('button', { name: 'Send to myself' }).click()
  await expect(sendAll(page)).toBeEnabled()
  expect(server.calls.filter((c) => !c.startsWith('GET'))).toEqual(['POST /', 'POST /a1/test'])

  await textBox(page).fill('Winter\nText!')
  await expect(sendAll(page)).toBeDisabled()
  await expect(page.getByText(EN.whyEdited)).toBeVisible()
  await expect(page.getByText(EN.testDone)).toHaveCount(0)

  await textBox(page).fill('Winter\nText')
  await expect(sendAll(page)).toBeEnabled()

  // «Send to myself» after an edit saves first, then tests.
  await textBox(page).fill('Winter\nText!')
  const before = server.calls.length
  await page.getByRole('button', { name: 'Send to myself' }).click()
  await expect(sendAll(page)).toBeEnabled()
  expect(server.calls.slice(before).filter((c) => !c.startsWith('GET'))).toEqual(['PATCH /a1', 'POST /a1/test'])
})

test('the counter turns red over the limit and says by how much; a photo lowers the limit', async ({ page }) => {
  await open(page)
  // 1,000 letters + the footer's 30 = 1,030: fine without a photo, over 1,024 with one.
  await textBox(page).fill('a'.repeat(1000))
  await expect(page.getByText(/1,030 of 4,096/)).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(JPEG)
  await expect(page.getByRole('alert')).toContainText('yours is 6 over')
  await expect(page.getByRole('alert')).toContainText('at most 1,024')

  await textBox(page).fill('a'.repeat(4100))
  const counter = page.getByText(/4,130 of 4,096/)
  await expect(counter.locator('xpath=..')).toHaveClass(/text-danger/)
  await expect(page.getByText('34 characters over')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Send to myself' })).toBeDisabled()
})

test('the confirmation names the number; at night it warns and does not forbid', async ({ page }) => {
  const server = new Announcements()
  server.audience = 1
  await open(page, server)
  await textBox(page).fill('Winter\nText')
  await page.getByRole('button', { name: 'Send to myself' }).click()

  // 12:00 in Almaty (07:00 UTC): no warning.
  await page.clock.setFixedTime(new Date('2026-12-20T07:00:00Z'))
  await sendAll(page).click()
  const dialog = page.getByRole('dialog', { name: 'Send to 1 guest?' })
  await expect(dialog).toBeVisible()
  await expect(dialog).not.toContainText('at night')
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // 23:40 in Almaty (18:40 UTC): the warning names the time, and the button still sends.
  await page.clock.setFixedTime(new Date('2026-12-20T18:40:00Z'))
  await sendAll(page).click()
  await expect(page.getByRole('dialog')).toContainText('It is 23:40 in Almaty: the guests will get the message at night. Better send it after 10:00.')
  await expect(page.getByRole('button', { name: 'Send to 1 guest' })).toBeEnabled()
})

test('when the guests changed, the confirmation shows the new number and waits for a new press', async ({ page }) => {
  const server = new Announcements()
  await open(page, server)
  await textBox(page).fill('Winter\nText')
  await page.getByRole('button', { name: 'Send to myself' }).click()
  server.sendReplies = [{ status: 409, json: { detail: { code: 'audience_changed', audience: 130 } } }]

  await sendAll(page).click()
  await page.getByRole('dialog', { name: 'Send to 124 guests?' }).getByRole('button', { name: 'Send to 124 guests' }).click()
  const dialog = page.getByRole('dialog', { name: 'Send to 130 guests?' })
  await expect(dialog).toContainText('now 130')
  // It never resends by itself.
  await page.waitForTimeout(600)
  expect(server.calls.filter((c) => c === 'POST /a1/send')).toHaveLength(1)

  await dialog.getByRole('button', { name: 'Send to 130 guests' }).click()
  await expect(page.getByText(EN.sendStarted)).toBeVisible()
  expect(server.bodies.filter((b) => b.path === 'POST /a1/send').map((b) => b.body)).toEqual([{ expected: 124 }, { expected: 130 }])
})

test('a double click on the confirming button sends one request', async ({ page }) => {
  const server = new Announcements()
  server.sendDelay = 400
  await open(page, server)
  await textBox(page).fill('Winter\nText')
  await page.getByRole('button', { name: 'Send to myself' }).click()
  await sendAll(page).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Send to 124 guests' }).dblclick()
  await expect(page.getByText(EN.sendStarted)).toBeVisible()
  expect(server.calls.filter((c) => c === 'POST /a1/send')).toHaveLength(1)
})

const REFUSALS: [string, Reply][] = [
  ['too_long', { status: 422, json: { detail: { code: 'too_long', limit: 4096, length: 4097, over: 1, with_photo: false } } }],
  ['too_long_photo', { status: 422, json: { detail: { code: 'too_long', limit: 1024, length: 1030, over: 6, with_photo: true } } }],
  ['text_required', { status: 422, json: { detail: { code: 'text_required' } } }],
  ['button_label_required', { status: 422, json: { detail: { code: 'button_label_required' } } }],
  ['button_host_required', { status: 422, json: { detail: { code: 'button_host_required' } } }],
  ['host_not_in_catalog', { status: 409, json: { detail: { code: 'host_not_in_catalog' } } }],
  ['promo_not_valid', { status: 409, json: { detail: { code: 'promo_not_valid' } } }],
  ['photo_unreadable', { status: 422, json: { detail: { code: 'photo_unreadable' } } }],
  ['photo_proportions', { status: 422, json: { detail: { code: 'photo_proportions' } } }],
  ['photo_too_big', { status: 422, json: { detail: { code: 'photo_too_big' } } }],
  ['photo_type', { status: 415, json: { detail: 'Only JPEG, PNG or WebP photos' } }],
  ['photo_too_big', { status: 413, json: { detail: 'Photo too large (max 20 MB)' } }],
  ['not_draft', { status: 409, json: { detail: { code: 'not_draft' } } }],
  ['not_tested', { status: 409, json: { detail: { code: 'not_tested' } } }],
  ['audience_changed', { status: 409, json: { detail: { code: 'audience_changed', audience: 0 } } }],
  ['no_audience', { status: 409, json: { detail: { code: 'no_audience' } } }],
  ['link_telegram', { status: 409, json: { detail: { code: 'link_telegram' } } }],
  ['start_guest_bot', { status: 409, json: { detail: { code: 'start_guest_bot' } } }],
  ['edited', { status: 409, json: { detail: { code: 'edited' } } }],
  ['telegram_failed', { status: 502, json: { detail: { code: 'telegram_failed' } } }],
  ['bot_off', { status: 503, json: { detail: { code: 'bot_off' } } }],
  ['two_factor_required', { status: 403, json: { detail: { code: 'two_factor_required' } } }],
  ['unknown', { status: 500, json: { detail: 'Server error' } }],
]

/** The sentence of a code, the count put in the form for 1 or for the rest. */
function sentence(code: string, count = 0) {
  const text = ERRORS[code] ?? ERRORS[`${code}_${count === 1 ? 'one' : 'other'}`]
  return text.replace('{{count}}', String(count))
}

test('every refusal of the API has a sentence of its own, with the way out where there is one', async ({ page }) => {
  const server = new Announcements()
  await open(page, server)
  await textBox(page).fill('Winter\nText')
  await page.getByRole('button', { name: 'Send to myself' }).click() // the draft exists now

  const counts: Record<string, number> = { too_long: 1, too_long_photo: 6 }
  const shown = new Set<string>()
  for (const [code, reply] of REFUSALS) {
    server.testReply = reply
    await page.getByRole('button', { name: 'Send to myself' }).click()
    const expected = sentence(code, counts[code])
    await expect(page.getByRole('alert')).toContainText(expected)
    shown.add(expected)
    if (code === 'start_guest_bot') {
      await expect(page.getByRole('alert').getByRole('link', { name: EN.errorLinkBot })).toHaveAttribute('href', 'https://t.me/day_guest_bot')
    }
    if (code === 'link_telegram') {
      await expect(page.getByRole('alert').getByRole('link', { name: EN.errorLinkSettings })).toHaveAttribute('href', '/settings')
    }
  }
  // 23 answers, 22 sentences: the 413 and the 422 of a too big photo say the same on purpose.
  expect(shown.size).toBe(REFUSALS.length - 1)
  expect(shown.has(ERRORS.unknown)).toBe(true)
})

test('text with tags is shown as typed, never as markup', async ({ page }) => {
  await open(page)
  const typed = '<b>Bold?</b>\n<script>window.__ran = true</script> <img src=x onerror="window.__ran = true">'
  await textBox(page).fill(typed)
  const bubble = preview(page)
  await expect(bubble).toContainText('<b>Bold?</b>')
  await expect(bubble).toContainText('<script>window.__ran = true</script>')
  await expect(bubble.locator('b, script, img')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __ran?: boolean }).__ran)).toBeUndefined()
})

test('leaving with unsaved text asks; saved text leaves at once', async ({ page }) => {
  await open(page)
  await textBox(page).fill('Winter\nText')
  await page.getByRole('link', { name: 'Hosts' }).first().click()
  const ask = page.getByRole('dialog', { name: EN.leaveTitle })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: EN.leaveStay }).click()
  await expect(page).toHaveURL(/\/admin$/)
  await expect(textBox(page)).toHaveValue('Winter\nText')

  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText(EN.saved)).toBeVisible()
  await page.getByRole('link', { name: 'Hosts' }).first().click()
  await expect(page).toHaveURL(/\/admin\/hosts$/)
})

test('the menu has «Announcements» first, «Hosts» second and «Day promo codes» third', async ({ page }) => {
  await open(page)
  const links = page.getByRole('navigation').getByRole('link')
  await expect(links).toHaveCount(3)
  await expect(links.nth(0)).toContainText('Announcements')
  await expect(links.nth(1)).toContainText('Hosts')
  await expect(links.nth(2)).toContainText('Day promo codes')
})

test('a staff member without two-factor is told how to turn it on, as on «Hosts»', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: me({ two_factor_enabled: false }) }))
  await page.route('**/api/v1/day/announcements**', (route) => route.fulfill({ status: 403, json: { detail: { code: 'two_factor_required' } } }))
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Turn on sign-in with a Telegram code' })).toBeVisible()
})

test('on a phone the screen has no sideways scroll, with a filled form and the past ones as cards', async ({ page }) => {
  const server = new Announcements()
  server.past = [{ id: 'now', title: 'New flats in Esentai City', status: 'sending', sent_at: '2026-12-19T11:05:00', recipients: 121, sent: 96, waiting: 25, failed: 0 }, ...PAST]
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, server)
  await textBox(page).fill(`${TEXT}\n${'A very long line without a break '.repeat(6)}`)
  await page.locator('input[type=file]').setInputFiles(JPEG)
  await page.locator('label').filter({ hasText: "A host's properties" }).click()
  await expect(page.getByRole('radio', { name: /A host's properties/ })).toBeChecked()
  await page.getByRole('button', { name: 'Send to myself' }).click()
  await expect(page.getByText(EN.testDone)).toBeVisible()

  await expect(page.getByRole('heading', { level: 2, name: EN.past })).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(page.getByRole('list').getByText('New flats in Esentai City')).toBeVisible()
  expect(await sidewaysScroll(page)).toBeNull()
  expect(await strayScrolls(page)).toEqual([])
})
