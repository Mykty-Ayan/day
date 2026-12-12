import { test, expect } from '../fixtures/e2e-auth'
import {
  createTestProperty,
  createTestBooking,
  createTestPricing,
  futureDate,
  API_BASE,
} from '../fixtures/test-data'

const guestNamePlaceholder = /guest name|имя гостя|қонақ/i
const addBookingButtonName = /create booking|add booking|создать|бронь/i

test.describe('Booking CRUD - E2E', () => {
  let bookingIdsToCleanup: string[] = []
  let propertyIdsToCleanup: string[] = []

  /** Creates an active property with pricing via API */
  async function setupActiveProperty(
    request: import('@playwright/test').APIRequestContext,
  ) {
    const data = createTestProperty()
    const res = await request.post(`${API_BASE}/properties`, { data })
    expect(res.ok(), `POST properties: ${res.status()}`).toBeTruthy()
    const prop = await res.json()
    propertyIdsToCleanup.push(prop.id)

    const statusRes = await request.post(`${API_BASE}/properties/${prop.id}/status`, {
      data: { status: 'active' },
    })
    expect(statusRes.ok(), `POST property status: ${statusRes.status()}`).toBeTruthy()
    const pricingRes = await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: createTestPricing(),
    })
    expect(pricingRes.ok(), `PUT pricing: ${pricingRes.status()}`).toBeTruthy()

    return prop
  }

  async function createBookingViaApi(
    request: import('@playwright/test').APIRequestContext,
    propId: string,
    overrides: Partial<Omit<import('../fixtures/test-data').TestBookingInput, 'property_id'>> = {},
  ) {
    const data = createTestBooking(propId, overrides)
    const res = await request.post(`${API_BASE}/bookings`, { data })
    expect(res.ok(), `POST bookings: ${res.status()}`).toBeTruthy()
    const booking = await res.json()
    bookingIdsToCleanup.push(booking.id)
    return { ...booking, guest_name: data.guest_name }
  }

  test.afterEach(async ({ request }) => {
    for (const id of bookingIdsToCleanup) {
      try { await request.delete(`${API_BASE}/bookings/${id}`) } catch { /* cleanup */ }
    }
    for (const id of propertyIdsToCleanup) {
      try { await request.delete(`${API_BASE}/properties/${id}`) } catch { /* cleanup */ }
    }
    bookingIdsToCleanup = []
    propertyIdsToCleanup = []
  })

  async function openCreateBooking(
    page: import('@playwright/test').Page,
    propertyId: string,
    checkIn = futureDate(14),
    checkOut = futureDate(17),
  ) {
    const query = new URLSearchParams({
      property_id: propertyId,
      check_in: checkIn,
      check_out: checkOut,
    })
    await page.goto(`/bookings/new?${query.toString()}`)
    await page.waitForLoadState('networkidle')
    await expect(page.getByRole('button', { name: addBookingButtonName })).toBeVisible({ timeout: 5000 })
  }

  test('create booking through form', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const guestName = `E2E Test Guest ${Date.now()}`
    const guestPhone = `+1555${Math.floor(Math.random() * 9000000 + 1000000)}`

    await openCreateBooking(page, prop.id)

    await page.locator('input[type="tel"]').first().fill(guestPhone)
    await page.getByPlaceholder(guestNamePlaceholder).first().fill(guestName)
    // The guest said they arrive at 17:00; the flat's 14:00 was picked to start with.
    await expect(page.locator('#create-in-time').getByRole('button', { name: '14:00', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.locator('#create-in-time').getByRole('button', { name: '17:00', exact: true }).click()

    // Submit
    await page.getByRole('button', { name: addBookingButtonName }).click()

    // Should redirect to booking detail or list
    await page.waitForURL(/\/bookings\/[^/]+$/, { timeout: 10000 })

    // Booking should be visible
    await expect(page.getByText(guestName, { exact: true }).first()).toBeVisible({ timeout: 5000 })

    // Cleanup
    const searchRes = await request.get(
      `${API_BASE}/bookings?search=${encodeURIComponent(guestName)}`,
    )
    if (searchRes.ok()) {
      const body = await searchRes.json()
      for (const b of body.items) {
        bookingIdsToCleanup.push(b.id)
      }
      expect(body.items[0].check_in.slice(11, 16)).toBe('17:00')
    }
  })

  test('a price agreed with the guest is asked once more and saved beside Day\'s', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const guestName = `E2E Own Price ${Date.now()}`

    await openCreateBooking(page, prop.id, futureDate(50), futureDate(52))
    await page.locator('input[type="tel"]').first().fill(`+1555${Math.floor(Math.random() * 9000000 + 1000000)}`)
    await page.getByPlaceholder(guestNamePlaceholder).first().fill(guestName)
    await page.getByLabel('Own price').fill('12 345')
    await page.getByRole('button', { name: addBookingButtonName }).click()

    // Money: the form names the price and Day's before it makes the booking.
    const ask = page.getByRole('alert').filter({ hasText: 'instead of' })
    await expect(ask).toContainText('12,345')
    await ask.getByRole('button', { name: addBookingButtonName }).click()
    await page.waitForURL(/\/bookings\/[0-9a-f-]{36}/, { timeout: 10000 })

    const id = new URL(page.url()).pathname.split('/').pop() as string
    bookingIdsToCleanup.push(id)
    const detail = await (await request.get(`${API_BASE}/bookings/${id}`)).json()
    expect(Number(detail.booking.total_price)).toBe(12345)
    expect(Number(detail.booking.calculated_price)).not.toBe(12345)
    // The way the next test sees that no booking was made finds this one.
    const query = new URLSearchParams({ property_id: prop.id, date_from: futureDate(50), date_to: futureDate(52) })
    expect((await (await request.get(`${API_BASE}/bookings?${query}`)).json()).items).toHaveLength(1)
  })

  test('a price not confirmed makes no booking, and the form stays as typed', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const guestName = `E2E Price Kept ${Date.now()}`

    await openCreateBooking(page, prop.id, futureDate(54), futureDate(56))
    await page.locator('input[type="tel"]').first().fill(`+1555${Math.floor(Math.random() * 9000000 + 1000000)}`)
    await page.getByPlaceholder(guestNamePlaceholder).first().fill(guestName)
    await page.getByLabel('Own price').fill('1')
    await page.getByRole('button', { name: addBookingButtonName }).click()
    await page.getByRole('alert').filter({ hasText: 'instead of' }).getByRole('button', { name: /cancel/i }).click()

    await expect(page).toHaveURL(/\/bookings\/new/)
    await expect(page.getByLabel('Own price')).toHaveValue('1')
    // The object is this test's own: any booking of it on these dates would be this one.
    const query = new URLSearchParams({ property_id: prop.id, date_from: futureDate(54), date_to: futureDate(56) })
    const found = await (await request.get(`${API_BASE}/bookings?${query}`)).json()
    expect(found.items).toHaveLength(0)
  })

  test('a price that is not a sum keeps the booking from being made', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    await openCreateBooking(page, prop.id, futureDate(58), futureDate(60))
    await page.locator('input[type="tel"]').first().fill(`+1555${Math.floor(Math.random() * 9000000 + 1000000)}`)
    await page.getByPlaceholder(guestNamePlaceholder).first().fill(`E2E Bad Price ${Date.now()}`)
    await page.getByLabel('Own price').fill('-5')
    await page.getByRole('button', { name: addBookingButtonName }).click()
    await expect(page.getByText('Enter the price in digits')).toBeVisible()
    await expect(page).toHaveURL(/\/bookings\/new/)
  })

  test('price calculator shows correct breakdown', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)

    await openCreateBooking(page, prop.id)
    await expect(page.getByText(/price breakdown|расчёт стоимости|баға/i)).toBeVisible({ timeout: 5000 })
    await expect(page.getByText(/total|итого|жалпы/i).first()).toBeVisible({ timeout: 5000 })
  })

  test('guest auto-suggest works', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const guestPhone = '+15557778899'
    // Create a booking so guest exists
    await createBookingViaApi(request, prop.id, {
      guest_name: 'AutoSuggest TestGuest',
      guest_phone: guestPhone,
      check_in: futureDate(60),
      check_out: futureDate(63),
    })

    await openCreateBooking(page, prop.id)

    // Suggestions are bound to phone search.
    await page.locator('input[type="tel"]').first().fill('777889')

    const suggestion = page.getByRole('button', { name: /AutoSuggest TestGuest/i }).first()
    await expect(suggestion).toBeVisible({ timeout: 5000 })
    await suggestion.click()
    await expect(page.getByPlaceholder(guestNamePlaceholder).first()).toHaveValue('AutoSuggest TestGuest')
  })

  test('a phone typed with 8 reads as +7, and finds the guest saved as 8…', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const tail = String(Date.now()).slice(-7)
    await createBookingViaApi(request, prop.id, {
      guest_name: 'Phone Eight Guest',
      guest_phone: `8700${tail}`,
      check_in: futureDate(70),
      check_out: futureDate(72),
    })

    await openCreateBooking(page, prop.id)
    const phone = page.locator('input[type="tel"]').first()
    await phone.pressSequentially(`8700${tail}`)
    const spaced = `+7 700 ${tail.slice(0, 3)} ${tail.slice(3, 5)} ${tail.slice(5)}`
    await expect(phone).toHaveValue(spaced)

    const suggestion = page.getByRole('button', { name: /Phone Eight Guest/ }).first()
    await expect(suggestion).toContainText(spaced)
    await suggestion.click()
    await expect(phone).toHaveValue(spaced)
  })

  test('booking appears in list after creation via API', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)

    await expect.poll(async () => {
      const res = await request.get(`${API_BASE}/bookings?search=${encodeURIComponent(booking.guest_name)}`)
      if (!res.ok()) return 0
      const body = await res.json()
      return body.total ?? body.items?.length ?? 0
    }).toBeGreaterThan(0)

    await page.goto('/bookings')
    await page.waitForLoadState('networkidle')
    await page.getByPlaceholder(/search by guest name|search/i).fill(booking.guest_name)
    await page.waitForTimeout(500)
    await expect(page.getByText(booking.guest_name, { exact: true })).toBeVisible({ timeout: 5000 })
  })

  test('a phone shows the list as cards with the debt, and no view switch', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/bookings')
    await page.waitForLoadState('networkidle')
    await page.getByPlaceholder(/search by guest name|search/i).fill(booking.guest_name)

    const row = page.getByRole('button', { name: new RegExp(booking.guest_name) })
    await expect(row).toBeVisible({ timeout: 5000 })
    // Nothing paid yet: the whole price is owed, and the list says so.
    await expect(row.getByText(/^Owed /)).toBeVisible()
    await expect(page.getByRole('radio', { name: /cards|table/i })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test('a payment taken from the list\'s booking shows on the list at once', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)

    await page.goto('/bookings')
    await page.waitForLoadState('networkidle')
    await page.getByPlaceholder(/search by guest name|search/i).fill(booking.guest_name)
    const row = page.getByRole('button', { name: new RegExp(booking.guest_name) })
    await expect(row.getByText(/^Owed /)).toBeVisible({ timeout: 5000 })

    await row.click()
    await page.getByRole('button', { name: /^add payment$/i }).first().click()
    await page.getByRole('dialog').getByRole('button', { name: /^Add / }).click()
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 10000 })
    // Back in the app, not a reload: the list must not show the debt it had before.
    await page.goBack()
    await page.getByPlaceholder(/search by guest name|search/i).fill(booking.guest_name)
    await expect(row.getByText('Paid', { exact: true })).toBeVisible({ timeout: 5000 })
  })

  test('the dates come first: the free objects show with their price, and one is booked from the list', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const guestName = `Dates First ${Date.now()}`

    await page.goto(`/bookings/new?check_in=${futureDate(40)}&check_out=${futureDate(42)}`)
    const option = page.getByRole('radio', { name: new RegExp(prop.internal_name) })
    await expect(option).toContainText(/\d/)
    await option.click()
    await expect(option).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('#create-property')).toContainText(prop.internal_name)

    await page.locator('input[type="tel"]').first().fill(`+1555${Math.floor(Math.random() * 9000000 + 1000000)}`)
    await page.getByPlaceholder(guestNamePlaceholder).first().fill(guestName)
    await page.getByRole('button', { name: addBookingButtonName }).click()
    await page.waitForURL(/\/bookings\/[0-9a-f-]{36}$/, { timeout: 10000 })

    const bookingId = page.url().split('/').pop() as string
    bookingIdsToCleanup.push(bookingId)
    const { booking } = await (await request.get(`${API_BASE}/bookings/${bookingId}`)).json()
    expect([booking.property_id, booking.guest_name]).toEqual([prop.id, guestName])
  })

  test('an object asked for that is taken on the dates says so, and is not booked', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    await createBookingViaApi(request, prop.id, { check_in: futureDate(50), check_out: futureDate(53) })

    await page.goto(`/bookings/new?property_id=${prop.id}&check_in=${futureDate(51)}&check_out=${futureDate(52)}`)
    await expect(page.getByText(`${prop.internal_name} is taken on these dates`, { exact: false })).toBeVisible()
    await expect(page.getByRole('radio', { name: new RegExp(prop.internal_name) })).toHaveCount(0)

    await page.locator('input[type="tel"]').first().fill('+15550001122')
    await page.getByPlaceholder(guestNamePlaceholder).first().fill('Taken Flat Guest')
    await page.getByRole('button', { name: addBookingButtonName }).click()
    await expect(page.getByText('Property is required')).toBeVisible()
    await expect(page).toHaveURL(/\/bookings\/new/)
  })

  test('the search counts the children: an object too small for the party is not offered', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const patch = await request.patch(`${API_BASE}/properties/${prop.id}`, { data: { max_guests: 2 } })
    expect(patch.ok(), `PATCH property: ${patch.status()}`).toBeTruthy()

    await page.goto(`/bookings/new?check_in=${futureDate(60)}&check_out=${futureDate(62)}`)
    const option = page.getByRole('radio', { name: new RegExp(prop.internal_name) })
    await page.getByLabel('Adults', { exact: true }).fill('2')
    await expect(option).toBeVisible()
    await page.getByLabel('Children', { exact: true }).fill('1')
    await expect(option).toHaveCount(0)
  })

  test('with nothing free for the party, the form says for how many guests', async ({ page }) => {
    // Nothing free is the server's answer here: the company's other objects do not matter.
    await page.route('**/bookings/availability**', (route) => route.fulfill({ json: { items: [] } }))
    await page.goto(`/bookings/new?check_in=${futureDate(60)}&check_out=${futureDate(62)}`)
    await page.getByLabel('Adults', { exact: true }).fill('9')
    await page.getByLabel('Children', { exact: true }).fill('8')
    await expect(page.getByText('No property is free on these dates for 17 guests')).toBeVisible()
  })

  test('an object asked for can be let go, and the rest of the form stays', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)

    await page.goto(`/bookings/new?property_id=${prop.id}`)
    await expect(page.locator('#create-property')).toContainText(prop.internal_name)
    await page.getByPlaceholder(guestNamePlaceholder).first().fill('Kept Guest')
    await page.getByRole('button', { name: 'Choose another property' }).click()

    await expect(page.locator('#create-property')).toHaveCount(0)
    await expect(page.getByPlaceholder(guestNamePlaceholder).first()).toHaveValue('Kept Guest')
  })

  test('a stay from Airbnb looks for free objects as from Airbnb', async ({ page }) => {
    await page.goto(`/bookings/new?check_in=${futureDate(64)}&check_out=${futureDate(66)}`)
    const searched = page.waitForRequest((r) => r.url().includes('/bookings/availability') && r.url().includes('source=airbnb'))
    await page.getByRole('radio', { name: 'Airbnb', exact: true }).click()
    await searched
  })

  test('the search takes the hours of each object until a time is picked by hand', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    // Its guests come at 16:00; the one before leaves at 15:00 on that day.
    const patch = await request.patch(`${API_BASE}/properties/${prop.id}`, { data: { check_in_hour: 16 } })
    expect(patch.ok(), `PATCH property: ${patch.status()}`).toBeTruthy()
    await createBookingViaApi(request, prop.id, {
      check_in: `${futureDate(70)}T14:00:00`,
      check_out: `${futureDate(72)}T15:00:00`,
    })

    await page.goto(`/bookings/new?check_in=${futureDate(72)}&check_out=${futureDate(74)}`)
    // The 14:00 on screen is not asked of each object: this one is free from its own 16:00.
    await expect(page.getByRole('radio', { name: new RegExp(prop.internal_name) })).toBeVisible()
    // Picked by hand, 14:00 is asked as it is, and the one before is still there then.
    await page.locator('#create-in-time').getByRole('button', { name: '14:00', exact: true }).click()
    await expect(page.getByRole('radio', { name: new RegExp(prop.internal_name) })).toHaveCount(0)
  })

  test('date range picker shows one month on mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/bookings/new')
    await page.waitForLoadState('networkidle')

    await page.getByRole('button', { name: /^dates$/i }).click()
    const calendarGrids = page.locator('[role="dialog"] [role="grid"]')
    await expect(calendarGrids.first()).toBeVisible({ timeout: 5000 })
    await expect(calendarGrids).toHaveCount(1)
  })

  test('edit booking', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)

    await page.goto(`/bookings/${booking.id}`)
    await page.waitForLoadState('networkidle')

    await page.getByRole('button', { name: /^Guests/ }).click()
    const panel = page.getByRole('dialog', { name: 'Guests' })

    await panel.locator('input[type="number"]').first().fill('5')

    await panel.getByRole('button', { name: /save/i }).click()
    // More guests change the price Day worked out: the form asks first.
    await panel.getByRole('button', { name: /^Reprice/ }).click()
    await expect(panel).toBeHidden({ timeout: 10000 })

    const detailRes = await request.get(`${API_BASE}/bookings/${booking.id}`)
    expect(detailRes.ok()).toBeTruthy()
    const detail = await detailRes.json()
    expect(detail.booking.adults_count).toBe(5)
  })

  test('search bookings', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const guestName = `SearchBooking-${Date.now()}`
    await createBookingViaApi(request, prop.id, { guest_name: guestName })

    await page.goto('/bookings')
    await page.waitForLoadState('networkidle')

    const searchInput = page.getByPlaceholder(/search/i)
    await searchInput.fill(guestName)
    await page.waitForTimeout(500) // debounce

    await expect(page.getByText(guestName)).toBeVisible({ timeout: 5000 })
  })

  test('filter bookings by status', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const pendingGuest = `PendingFilter-${Date.now()}`
    const confirmedGuest = `ConfirmedFilter-${Date.now()}`
    await createBookingViaApi(request, prop.id, {
      guest_name: pendingGuest,
      check_in: futureDate(30),
      check_out: futureDate(33),
    })
    const confirmed = await createBookingViaApi(request, prop.id, {
      guest_name: confirmedGuest,
      check_in: futureDate(40),
      check_out: futureDate(43),
    })
    const confirmRes = await request.post(`${API_BASE}/bookings/${confirmed.id}/status`, {
      data: { status: 'confirmed' },
    })
    expect(confirmRes.ok()).toBeTruthy()

    await page.goto('/bookings')
    await page.waitForLoadState('networkidle')
    await expect(page.getByText(pendingGuest)).toBeVisible()
    await expect(page.getByText(confirmedGuest)).toBeVisible()

    // The status filter is a group of radio buttons; the backend filters the list.
    // The list is replaced by a spinner while the new page loads, so wait for the
    // response first, and only then check which bookings are on screen.
    for (const [label, status, shown, hidden] of [
      ['Pending', 'pending', pendingGuest, confirmedGuest],
      ['Confirmed', 'confirmed', confirmedGuest, pendingGuest],
    ]) {
      await Promise.all([
        page.waitForResponse(
          (resp) => resp.url().includes('/api/v1/bookings') && resp.url().includes(`status=${status}`),
        ),
        page.getByRole('radio', { name: label }).click(),
      ])
      await expect(page.getByText(shown)).toBeVisible()
      await expect(page.getByText(hidden)).toHaveCount(0)
    }
  })

  test('filter bookings by property', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const booking = await createBookingViaApi(request, prop.id)

    await page.goto('/bookings')
    await page.waitForLoadState('networkidle')

    const propertyFilter = page.locator('button[role="combobox"]').first()
    if (await propertyFilter.isVisible({ timeout: 3000 }).catch(() => false)) {
      await propertyFilter.click()
      await page.getByRole('option', { name: new RegExp(prop.internal_name, 'i') }).click()
      await page.waitForTimeout(500)
    }

    await expect(page.getByText(booking.guest_name)).toBeVisible({ timeout: 5000 })
  })
})
