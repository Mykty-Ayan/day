import { test, expect } from '../fixtures/e2e-auth'
import {
  calendarDay,
  createTestProperty,
  createTestBooking,
  createTestPricing,
  futureDate,
  API_BASE,
} from '../fixtures/test-data'

test.describe('Booking Edit - E2E', () => {
  let bookingIdsToCleanup: string[] = []

  /** The booking's screen, and one block of it opened in the panel by its row. */
  async function openBlock(page: import('@playwright/test').Page, bookingId: string, block: string) {
    await page.goto(`/bookings/${bookingId}`)
    await page.waitForLoadState('networkidle')
    // The dates are changed from the stay at the top, the rest from the "Booking" card.
    await page.getByRole('button', { name: block === 'Dates' ? /Edit: Dates/ : new RegExp(`^${block}`) }).click()
    const panel = page.getByRole('dialog', { name: block })
    await expect(panel).toBeVisible()
    return panel
  }

  async function setupActiveProperty(
    request: import('@playwright/test').APIRequestContext,
  ) {
    const data = createTestProperty()
    const res = await request.post(`${API_BASE}/properties`, { data })
    const prop = await res.json()

    await request.post(`${API_BASE}/properties/${prop.id}/status`, {
      data: { status: 'active' },
    })
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: createTestPricing(),
    })

    return prop
  }

  async function createBookingViaApi(
    request: import('@playwright/test').APIRequestContext,
    propId: string,
    overrides: Partial<Omit<import('../fixtures/test-data').TestBookingInput, 'property_id'>> & { rental_mode?: 'daily' | 'hourly' } = {},
  ) {
    const data = createTestBooking(propId, overrides)
    const res = await request.post(`${API_BASE}/bookings`, { data })
    const booking = await res.json()
    bookingIdsToCleanup.push(booking.id)
    return { ...booking, guest_name: data.guest_name }
  }

  test.afterEach(async ({ request }) => {
    for (const id of bookingIdsToCleanup) {
      try { await request.delete(`${API_BASE}/bookings/${id}`) } catch { /* cleanup */ }
    }
    bookingIdsToCleanup = []
  })

  test('an old edit link opens the booking screen', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)

    await page.goto(`/bookings/${booking.id}/edit`)
    await expect(page).toHaveURL(new RegExp(`/bookings/${booking.id}$`))
    await expect(page.getByRole('button', { name: /Edit: Dates/ })).toBeVisible()
  })

  test('a block opens with the booking as it is', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id, { adults_count: 3 })

    const panel = await openBlock(page, booking.id, 'Guests')
    await expect(panel.locator('input[type="number"]').first()).toHaveValue('3')
    // Nothing changed yet: nothing to save.
    await expect(panel.getByRole('button', { name: /save/i })).toBeDisabled()
  })

  test('a daily stay takes the time the guest agreed on', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id, {
      check_in: futureDate(20),
      check_out: futureDate(22),
    })

    const panel = await openBlock(page, booking.id, 'Dates')
    // Not one of the usual hours: typed into "other", the way a phone keypad gives it.
    await panel.locator('#edit-in-time').getByRole('textbox', { name: 'other' }).fill('1630')
    await panel.getByRole('button', { name: /save/i }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(detail.booking.check_in.slice(0, 16)).toBe(`${futureDate(20)}T16:30`)
    expect(detail.booking.check_out.slice(0, 10)).toBe(futureDate(22))
  })

  test('a usual hour is one press', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id, {
      check_in: futureDate(24),
      check_out: futureDate(26),
    })

    const panel = await openBlock(page, booking.id, 'Dates')
    await panel.locator('#edit-out-time').getByRole('button', { name: '10:00', exact: true }).click()
    await panel.getByRole('button', { name: /save/i }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(detail.booking.check_out.slice(0, 16)).toBe(`${futureDate(26)}T10:00`)
  })

  test('more guests reprice the stay when asked to', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id, {
      check_in: futureDate(30),
      check_out: futureDate(33),
    })

    const panel = await openBlock(page, booking.id, 'Guests')
    await panel.locator('input[type="number"]').first().fill('5')
    await panel.getByRole('button', { name: /save/i }).click()
    // More guests change the price Day worked out: the panel asks before saving.
    await panel.getByRole('button', { name: /^Reprice/ }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(detail.booking.adults_count).toBe(5)
    expect(Number(detail.booking.total_price)).toBeGreaterThan(Number(booking.total_price))
  })

  test('a change that would reprice can keep the price already agreed', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id, {
      check_in: futureDate(40),
      check_out: futureDate(43),
    })

    const panel = await openBlock(page, booking.id, 'Guests')
    await panel.locator('input[type="number"]').nth(1).fill('2')
    await panel.getByRole('button', { name: /save/i }).click()
    await panel.getByRole('button', { name: /^Keep/ }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(detail.booking.children_count).toBe(2)
    expect(Number(detail.booking.total_price)).toBe(Number(booking.total_price))
  })

  test('a price set by hand gets the difference on top when asked to', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id, {
      check_in: futureDate(54),
      check_out: futureDate(56),
    })
    const agreed = Number(booking.calculated_price) + 77
    await request.patch(`${API_BASE}/bookings/${booking.id}`, { data: { total_price: agreed } })

    const panel = await openBlock(page, booking.id, 'Guests')
    await panel.locator('input[type="number"]').first().fill('5')
    await panel.getByRole('button', { name: /save/i }).click()
    // Without the question the change was free: the server keeps a price set by hand.
    await expect(panel.getByRole('alert')).toContainText('set by hand')
    await panel.getByRole('button', { name: /^Reprice/ }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const { booking: saved } = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    const added = Number(saved.calculated_price) - Number(booking.calculated_price)
    expect(added).toBeGreaterThan(0)
    expect(Number(saved.total_price)).toBe(agreed + added)
  })

  test('fewer nights of a hand-priced stay: the price is asked, then the rule they break is shown', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    await request.patch(`${API_BASE}/properties/${prop.id}`, { data: { min_nights: 2 } })
    const booking = await createBookingViaApi(request, prop.id, { check_in: futureDate(10), check_out: futureDate(13) })
    const agreed = Number(booking.calculated_price) + 77
    await request.patch(`${API_BASE}/bookings/${booking.id}`, { data: { total_price: agreed } })

    const panel = await openBlock(page, booking.id, 'Dates')
    await panel.locator('#edit-date-range').click()
    await (await calendarDay(page, futureDate(10))).click()
    await (await calendarDay(page, futureDate(11))).click()
    await panel.getByRole('button', { name: /^save$/i }).click()
    await panel.getByRole('button', { name: /^Reprice/ }).click()
    // The refusal names the rule; "anyway" sends the price chosen before it.
    await panel.getByRole('button', { name: 'Save anyway' }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const { booking: saved } = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(saved.check_out.slice(0, 10)).toBe(futureDate(11))
    expect(Number(saved.total_price)).toBe(agreed + Number(saved.calculated_price) - Number(booking.calculated_price))
  })

  test('an own price is saved once confirmed, and the booking says it was set by hand', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id, {
      check_in: futureDate(44),
      check_out: futureDate(46),
    })

    const panel = await openBlock(page, booking.id, 'Price')
    await panel.getByLabel('New booking price').fill('12 345')
    await panel.getByRole('button', { name: /save/i }).click()
    // Money: the panel names the old and the new price before it saves.
    await expect(panel.getByRole('alert')).toContainText('12,345')
    await panel.getByRole('button', { name: /save/i }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(Number(detail.booking.total_price)).toBe(12345)
    // What Day worked out stays: "changed by hand" is read from the difference.
    expect(Number(detail.booking.calculated_price)).toBe(Number(booking.calculated_price))
    await expect(page.getByRole('button', { name: /^Price/ })).toContainText('Price changed by hand')
  })

  test('a price not confirmed is not saved', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id, {
      check_in: futureDate(47),
      check_out: futureDate(49),
    })

    const panel = await openBlock(page, booking.id, 'Price')
    await panel.getByLabel('New booking price').fill('1')
    await panel.getByRole('button', { name: /save/i }).click()
    await panel.getByRole('button', { name: /cancel/i }).click()
    // Back to the form, the sum still typed in.
    await expect(panel.getByLabel('New booking price')).toHaveValue('1')

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(Number(detail.booking.total_price)).toBe(Number(booking.total_price))
  })

  test('a price that is not a sum says how to type it', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)

    const panel = await openBlock(page, booking.id, 'Price')
    await panel.getByLabel('New booking price').fill('-5')
    await expect(panel.getByText('Enter the price in digits')).toBeVisible()
    await panel.getByRole('button', { name: /save/i }).click()
    await expect(panel.getByRole('alert')).toHaveCount(0)
  })

  test('notes are saved and shown on the screen', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)
    const note = `Late arrival ${Date.now()}`

    const panel = await openBlock(page, booking.id, 'Notes')
    await panel.locator('textarea').fill(note)
    await panel.getByRole('button', { name: /save/i }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })
    await expect(page.getByTestId('stay-note')).toHaveText(note)
  })

  test('a door code is typed, saved, shown on the card and cleared again', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)

    let panel = await openBlock(page, booking.id, 'Door code')
    await panel.getByTestId('door-code').fill(' 4512# ')
    await panel.getByRole('button', { name: /save/i }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })
    // The card shows it, and the server keeps it trimmed.
    await expect(page.getByRole('button', { name: /^Door code\s*4512#/ })).toBeVisible()
    const saved = await request.get(`${API_BASE}/bookings/${booking.id}`)
    expect((await saved.json()).booking.door_code).toBe('4512#')
    // The history says it changed, without the code.
    await expect(page.getByText('Door code changed')).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: 'Door code changed' })).not.toContainText('4512')

    await page.getByRole('button', { name: /^Door code/ }).click()
    panel = page.getByRole('dialog', { name: 'Door code' })
    await expect(panel.getByTestId('door-code')).toHaveValue('4512#')
    await panel.getByTestId('door-code').fill('')
    await panel.getByRole('button', { name: /save/i }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })
    await expect(page.getByRole('button', { name: /^Door code\s*Not set/ })).toBeVisible()
    expect(((await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()).booking).door_code).toBeNull()
  })

  test('a note is on the first screen, under the guest, and opens for editing there', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const note = `Arrives after midnight ${Date.now()}`
    const booking = await createBookingViaApi(request, prop.id, { notes: note })
    // A laptop: the details card falls under payments, deposits and files, two screens down.
    await page.setViewportSize({ width: 1000, height: 800 })
    await page.goto(`/bookings/${booking.id}`)
    await page.waitForLoadState('networkidle')

    const shown = page.getByTestId('stay-note')
    await expect(shown).toHaveText(note)
    const box = (await shown.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(800)

    await page.getByRole('button', { name: 'Edit: Notes' }).click()
    await expect(page.getByRole('dialog', { name: 'Notes' }).locator('textarea')).toHaveValue(note)
  })

  test('the Dates panel moves the stay to another flat, a taken one is marked', async ({ page, request }) => {
    const from = await setupActiveProperty(request)
    const free = await setupActiveProperty(request)
    const taken = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, from.id, { check_in: futureDate(50), check_out: futureDate(52) })
    await createBookingViaApi(request, taken.id, { check_in: futureDate(51), check_out: futureDate(53) })

    const panel = await openBlock(page, booking.id, 'Dates')
    await panel.locator('#edit-flat').click()
    // A hint, not a lock: a guest moved mid-stay may need a flat that frees up today.
    await expect(page.getByRole('option', { name: new RegExp(`^${taken.internal_name} · taken`) })).toBeVisible()
    await page.getByRole('option', { name: free.internal_name, exact: true }).click()
    await panel.getByRole('button', { name: /save/i }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(detail.booking.property_id).toBe(free.id)
    // Another flat alone keeps the agreed price, as a move on the chessboard does.
    expect(Number(detail.booking.total_price)).toBe(Number(booking.total_price))
  })

  test('an hourly stay is a start and a length; the night ends the next day', async ({ page, request }) => {
    const data = createTestProperty()
    const prop = await (await request.post(`${API_BASE}/properties`, { data: { ...data, rental_mode: 'both' } })).json()
    await request.post(`${API_BASE}/properties/${prop.id}/status`, { data: { status: 'active' } })
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: { ...createTestPricing(), hourly_price: 3000, price_3h: 8000, price_6h: 12000, price_night: 15000, night_to: '12:00:00' },
    })
    const booking = await createBookingViaApi(request, prop.id, {
      check_in: `${futureDate(60)}T15:00:00`,
      check_out: `${futureDate(60)}T18:00:00`,
      rental_mode: 'hourly',
    })

    const panel = await openBlock(page, booking.id, 'Dates')
    // Opened as it is: three hours from 15:00.
    await expect(panel.locator('#edit-hours-length').getByRole('button', { name: /^3 h/ })).toHaveAttribute('aria-pressed', 'true')
    await panel.locator('#edit-hours-start').getByRole('button', { name: '22:00', exact: true }).click()
    await panel.locator('#edit-hours-length').getByRole('button', { name: /^Night/ }).click()
    await panel.getByRole('button', { name: /save/i }).click()
    // Other hours change the price Day worked out: keep the agreed one.
    await panel.getByRole('button', { name: /^Keep/ }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(detail.booking.check_in.slice(0, 16)).toBe(`${futureDate(60)}T22:00`)
    expect(detail.booking.check_out.slice(0, 16)).toBe(`${futureDate(61)}T12:00`)
  })

  test('a cancelled booking says so and keeps only its notes open', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)
    await request.post(`${API_BASE}/bookings/${booking.id}/status`, { data: { status: 'cancelled' } })

    await page.goto(`/bookings/${booking.id}`)
    await page.waitForLoadState('networkidle')
    await expect(page.getByText('Booking cancelled')).toBeVisible()
    await expect(page.getByText('Paid', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Create deposit/i })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Edit: Dates/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Price/ })).toHaveCount(0)
    // Nothing is taken on a cancelled stay; what came in is only given back.
    await expect(page.getByRole('button', { name: /^add payment$/i })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Notes/ })).toBeVisible()
  })
})
