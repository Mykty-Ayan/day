import { test, expect } from '../fixtures/e2e-auth'
import {
  cleaningStatus,
  createTestCleaner,
  createTestProperty,
  createTestPricing,
  futureDate,
  API_BASE,
} from '../fixtures/test-data'
import type { Page } from '../fixtures/e2e-auth'

test.describe('Cleaner Dashboard - E2E', () => {
  let propertyIdsToCleanup: string[] = []
  let taskIdsToCleanup: string[] = []

  async function setupActiveProperty(
    request: import('@playwright/test').APIRequestContext,
  ) {
    const data = createTestProperty()
    const res = await request.post(`${API_BASE}/properties`, { data })
    const prop = await res.json()
    propertyIdsToCleanup.push(prop.id)

    await request.post(`${API_BASE}/properties/${prop.id}/status`, {
      data: { status: 'active' },
    })
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: createTestPricing(),
    })

    return prop
  }

  async function createAssignedTask(
    request: import('@playwright/test').APIRequestContext,
    propertyId: string,
  ) {
    const { id: cleanerId } = await createTestCleaner(request)
    const data = {
      property_id: propertyId,
      type: 'post_checkout',
      scheduled_date: futureDate(1),
      cleaner_id: cleanerId,
      notes: `Cleaner dashboard test ${Date.now()}`,
    }
    const res = await request.post(`${API_BASE}/cleaning`, { data })
    const task = await res.json()
    taskIdsToCleanup.push(task.id)

    await request.post(`${API_BASE}/cleaning/${task.id}/status`, {
      data: { status: 'assigned', target_status: 'assigned' },
    })

    return task
  }

  function transitionButton(page: Page, status: 'in_progress' | 'done') {
    const statusPattern =
      status === 'in_progress'
        ? /in[\s_-]?progress/i
        : /done/i

    return page
      .getByTestId(`cleaning-transition-${status}`)
      .or(page.getByRole('button', { name: new RegExp(`transition to ${statusPattern.source}`, 'i') }))
  }

  test.afterEach(async ({ request }) => {
    for (const id of taskIdsToCleanup) {
      try { await request.delete(`${API_BASE}/cleaning/${id}`) } catch { /* cleanup */ }
    }
    for (const id of propertyIdsToCleanup) {
      try { await request.delete(`${API_BASE}/properties/${id}`) } catch { /* cleanup */ }
    }
    taskIdsToCleanup = []
    propertyIdsToCleanup = []
  })

  test('mobile cleaner routes use cleaner shell only with safe-area insets', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const task = await createAssignedTask(request, prop.id)

    await page.setViewportSize({ width: 390, height: 844 })

    await page.goto('/cleaner')
    await page.waitForLoadState('networkidle')

    await expect(page.locator('header nav')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^More$/i })).toHaveCount(0)
    await expect(page.locator('div.safe-area-top').first()).toBeVisible({ timeout: 5000 })
    // No way into the owner's cleanings: the old bottom menu's «All» led there (audit, 13 Dec).
    await expect(page.locator('a[href="/cleaning"]')).toHaveCount(0)

    await page.goto(`/cleaner/${task.id}`)
    await page.waitForLoadState('networkidle')

    await expect(page.locator('header nav')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^More$/i })).toHaveCount(0)
    await expect(page.locator('div.safe-area-top').first()).toBeVisible({ timeout: 5000 })
    await expect(page.locator('div.safe-area-bottom').first()).toBeVisible({ timeout: 5000 })
  })

  test('cleaning page shows task list', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    await createAssignedTask(request, prop.id)

    await page.goto('/cleaning')
    await page.waitForLoadState('networkidle')

    // Task list should be visible with property name
    await expect(page.getByText(prop.name as string).first()).toBeVisible({ timeout: 5000 })
  })

  test('task cards show property info', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    await createAssignedTask(request, prop.id)

    await page.goto('/cleaning')
    await page.waitForLoadState('networkidle')

    // Should show property name
    await expect(page.getByText(prop.name as string).first()).toBeVisible({ timeout: 5000 })

    // The task's row names its kind and status, on a phone and a wide screen alike.
    const row = page.getByRole('button', { name: prop.internal_name as string })
    await expect(row).toContainText(/Post Checkout|Mid Stay|On Demand/)
    await expect(row).toContainText(/Pending|Assigned|In Progress|Done|Verified/)
  })

  test('open task - checklist appears', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const task = await createAssignedTask(request, prop.id)

    await page.goto(`/cleaning/${task.id}`)
    await page.waitForLoadState('networkidle')

    // Task details should show
    await expect(page.getByText(/task details/i)).toBeVisible({ timeout: 5000 })
    await expect(page.getByText(prop.name as string)).toBeVisible({ timeout: 5000 })

    // Overview and Report tabs should be visible
    await expect(page.getByRole('tab', { name: /overview/i })).toBeVisible({ timeout: 5000 })
    await expect(page.getByRole('tab', { name: /report/i })).toBeVisible({ timeout: 5000 })
  })

  test('complete task lifecycle via UI', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const task = await createAssignedTask(request, prop.id)

    await page.goto(`/cleaning/${task.id}`)
    await page.waitForLoadState('networkidle')

    // assigned -> in_progress
    const startBtn = transitionButton(page, 'in_progress')
    await expect(startBtn).toBeVisible({ timeout: 5000 })
    await startBtn.click()

    // in_progress -> done (the button is there once the start went through)
    const doneBtn = transitionButton(page, 'done')
    await expect(doneBtn).toBeVisible({ timeout: 5000 })
    await doneBtn.click()

    await expect.poll(() => cleaningStatus(request, task.id)).toBe('done')
  })

  test('submit report marks task as done', async ({ page, request }) => {
    const prop = await setupActiveProperty(request)
    const task = await createAssignedTask(request, prop.id)

    // Progress task to in_progress via API
    await request.post(`${API_BASE}/cleaning/${task.id}/status`, {
      data: { target_status: 'in_progress' },
    })

    // The cleaner's page: finishing a cleaning asks for the report first
    await page.goto(`/cleaner/${task.id}`)
    await page.getByRole('button', { name: /mark as done/i }).click()
    await page.getByPlaceholder(/any issues or comments/i).fill('All rooms cleaned thoroughly')
    await page.getByRole('button', { name: /^submit report$/i }).click()

    await expect
      .poll(async () => (await (await request.get(`${API_BASE}/cleaning/${task.id}`)).json()).task.status)
      .toBe('done')
    const detail = await (await request.get(`${API_BASE}/cleaning/${task.id}`)).json()
    expect(detail.report.report.notes).toBe('All rooms cleaned thoroughly')
  })
})
