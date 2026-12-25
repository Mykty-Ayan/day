import { test, expect } from '../fixtures/e2e-auth'
import {
  createTestProperty,
  createTestBooking,
  createTestPricing,
  API_BASE,
} from '../fixtures/test-data'

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// The chessboard's days are the browser's local days.
const local = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const inDays = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return local(d)
}

// The chart is at /properties/gantt; a booking is a button named "guest, dates".
test.describe('Booking Gantt Chart - E2E', () => {
  async function activeFlat(
    request: import('@playwright/test').APIRequestContext,
    overrides: Partial<import('../fixtures/test-data').TestPropertyInput> = {},
  ) {
    const data = createTestProperty(overrides)
    const res = await request.post(`${API_BASE}/properties`, { data })
    const { id } = await res.json()
    await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
    await request.put(`${API_BASE}/properties/${id}/pricing`, { data: createTestPricing() })
    return { id: id as string, internalName: data.internal_name }
  }

  async function book(
    request: import('@playwright/test').APIRequestContext,
    propertyId: string,
    overrides: Partial<Omit<import('../fixtures/test-data').TestBookingInput, 'property_id'>> = {},
  ) {
    const data = createTestBooking(propertyId, overrides)
    const res = await request.post(`${API_BASE}/bookings`, { data })
    expect(res.status(), await res.text()).toBe(201)
    return { id: (await res.json()).id as string, guest: data.guest_name }
  }

  const bar = (page: import('@playwright/test').Page, guest: string) =>
    page.getByRole('button', { name: new RegExp(`^${guest},`) })

  test('a booking is a bar on the chart', { tag: '@desktop' }, async ({ page, request }) => {
    const flat = await activeFlat(request)
    const { guest } = await book(request, flat.id, {
      check_in: inDays(0),
      check_out: inDays(1),
      guest_name: 'Gantt Bar Guest',
    })

    await page.goto('/properties/gantt')

    await expect(bar(page, guest)).toBeVisible()
  })

  test('the bar is coloured by where the stay is, not by a colour picked for it', { tag: '@desktop' }, async ({ page, request }) => {
    const flat = await activeFlat(request)
    const { guest } = await book(request, flat.id, {
      check_in: inDays(1),
      check_out: inDays(2),
      guest_name: 'Gantt Colour Guest',
      gantt_color: '#EF4444',
    })

    await page.goto('/properties/gantt')

    // A booking still to confirm: dashed, as the legend shows it.
    await expect(bar(page, guest)).toHaveClass(/border-dashed/)
    await expect(bar(page, guest)).not.toHaveCSS('background-color', 'rgb(239, 68, 68)')
  })

  test('hover on a bar shows the guest in a tooltip', { tag: '@desktop' }, async ({ page, request }) => {
    const flat = await activeFlat(request)
    const { guest } = await book(request, flat.id, {
      check_in: inDays(0),
      check_out: inDays(1),
      guest_name: 'Tooltip Test Guest',
    })

    await page.goto('/properties/gantt')
    // The bar prints the name itself; the tooltip adds it as a line of its own
    const tooltip = page.locator('p').filter({ hasText: guest })
    await expect(bar(page, guest)).toBeVisible()
    await expect(tooltip).toHaveCount(0)
    await bar(page, guest).hover()

    await expect(tooltip).toBeVisible()
  })

  test('click on a bar opens the booking in a panel, and from it the full booking', { tag: '@desktop' }, async ({ page, request }) => {
    const flat = await activeFlat(request)
    const { id, guest } = await book(request, flat.id, { check_in: inDays(0), check_out: inDays(1) })

    await page.goto('/properties/gantt')
    await bar(page, guest).click()

    const panel = page.getByRole('dialog', { name: guest })
    await expect(panel).toBeVisible()
    await expect(page).toHaveURL(/\/properties\/gantt/)
    await panel.getByRole('link', { name: 'Open full booking' }).click()
    await expect(page).toHaveURL(new RegExp(`/bookings/${id}\\?from=gantt`))
  })

  test('drag a bar onto another flat moves the booking', { tag: '@desktop' }, async ({ page, request }) => {
    const source = await activeFlat(request, { internal_name: 'gantt-drag-from' })
    const target = await activeFlat(request, { internal_name: 'gantt-drag-to' })
    const { id, guest } = await book(request, source.id, { check_in: inDays(0), check_out: inDays(1) })

    await page.goto('/properties/gantt')
    await bar(page, guest).dragTo(page.getByText(target.internalName, { exact: true }).first())

    await expect
      .poll(async () => (await (await request.get(`${API_BASE}/bookings/${id}`)).json()).booking.property_id)
      .toBe(target.id)
  })

  test('two clicks on free nights start a booking for those nights', { tag: '@desktop' }, async ({ page, request }) => {
    const flat = await activeFlat(request)
    const now = new Date()
    // Next month: always ahead, and always on the screen after the arrow
    const from = new Date(now.getFullYear(), now.getMonth() + 1, 10)
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 12)
    const cell = (d: Date) =>
      page.getByRole('button', {
        name: `${flat.internalName}, ${WEEKDAYS[d.getDay()]} ${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`,
      })

    await page.goto('/properties/gantt')
    await page.getByRole('button', { name: 'Next month' }).click()
    // The first night, then the last: the guest leaves the morning after it.
    await cell(from).click()
    await cell(to).click()

    await expect(page).toHaveURL(/\/bookings\/new\?/)
    const url = new URL(page.url())
    expect(url.searchParams.get('property_id')).toBe(flat.id)
    expect(url.searchParams.get('check_in')).toBe(local(from))
    expect(url.searchParams.get('check_out')).toBe(local(new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1)))
    expect(url.searchParams.get('from')).toBe('gantt')
  })

  test('a night a guest leaves in the evening is sold again: two bookings halve its cell', { tag: '@desktop' }, async ({ page, request }) => {
    const flat = await activeFlat(request)
    const leaving = await book(request, flat.id, {
      check_in: inDays(-2),
      check_out: `${inDays(0)}T23:00:00`,
      guest_name: 'Evening Leaver',
    })
    const today = new Date()
    const cell = page.getByRole('button', {
      name: `${flat.internalName}, ${WEEKDAYS[today.getDay()]} ${today.getDate()} ${SHORT_MONTHS[today.getMonth()]}`,
    })

    await page.goto('/properties/gantt')
    // The guest's bar goes half into the last day; the other half is the night, still to sell.
    const box = (await cell.boundingBox())!
    const gone = (await bar(page, leaving.guest).boundingBox())!
    expect(gone.x + gone.width).toBeGreaterThan(box.x + 10)
    expect(gone.x + gone.width).toBeLessThan(box.x + box.width / 2 + 2)
    const free = { x: box.width - 6, y: box.height / 2 }
    await cell.click({ position: free })
    await cell.click({ position: free })
    await expect(page.getByText('Evening Leaver leaves at 23:00')).toBeVisible()
    await page.getByRole('button', { name: 'Book from 23:00' }).click()
    await expect(page).toHaveURL(/\/bookings\/new\?/)
    await expect(page.locator('#create-in-time').getByRole('textbox', { name: 'other' })).toHaveValue('23:00')

    const next = await book(request, flat.id, {
      check_in: `${inDays(0)}T23:59:00`,
      check_out: inDays(1),
      guest_name: 'Night Comer',
    })
    await page.goto('/properties/gantt')
    await expect(bar(page, next.guest)).toBeVisible()
    const [left, right] = [(await bar(page, leaving.guest).boundingBox())!, (await bar(page, next.guest).boundingBox())!]
    // Side by side at one height: the row is no taller than before.
    expect(right.y).toBe(left.y)
    expect(right.height).toBe(left.height)
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width)
    expect((await cell.boundingBox())!.height).toBe(box.height)
  })

  test('month navigation shows the bookings of that month', { tag: '@desktop' }, async ({ page, request }) => {
    const flat = await activeFlat(request)
    const now = new Date()
    // The chart shows the month before, the month and the month after: three
    // months ahead is out of the first screen and comes in on the second arrow.
    const { guest } = await book(request, flat.id, {
      check_in: local(new Date(now.getFullYear(), now.getMonth() + 3, 10)),
      check_out: local(new Date(now.getFullYear(), now.getMonth() + 3, 12)),
      guest_name: 'Far Month Guest',
    })
    const next = page.locator('button:has(svg.lucide-chevron-right)').first()
    const previous = page.locator('button:has(svg.lucide-chevron-left)').first()

    await page.goto('/properties/gantt')
    await expect(page.getByText(flat.internalName, { exact: true }).first()).toBeVisible()
    await expect(bar(page, guest)).toHaveCount(0)

    // A month that is not loaded yet shows a spinner instead of the chart, on which
    // "no bar" would hold too: wait for the chart's rows before saying a bar is not there.
    const rows = page.getByText(flat.internalName, { exact: true }).first()
    await next.click()
    await expect(rows).toBeVisible()
    await expect(bar(page, guest)).toHaveCount(0)
    await next.click()
    await expect(bar(page, guest)).toBeVisible()

    await previous.click()
    await previous.click()
    await expect(rows).toBeVisible()
    await expect(bar(page, guest)).toHaveCount(0)
  })
})
