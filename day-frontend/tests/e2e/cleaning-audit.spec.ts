/**
 * Cleanings and the cleaner, from the interface audit of 13 Dec:
 * - the owner reads a report by its points' names, not «Item 1, Item 2»;
 * - a template goes only after a yes: its points go with it;
 * - points move up and down by buttons, not by a drag alone;
 * - the cleaner is not offered photos that nothing stores.
 */
import { test, expect } from '../fixtures/e2e-auth'
import { createTestCleaner, createTestProperty, futureDate, API_BASE } from '../fixtures/test-data'

async function templateWithPoints(request: import('@playwright/test').APIRequestContext, titles: string[]) {
  const template = await (await request.post(`${API_BASE}/checklists`, { data: { name: `Audit ${Date.now()}` } })).json()
  const items: { id: string; title: string }[] = []
  for (const title of titles) {
    const made = await request.post(`${API_BASE}/checklists/${template.id}/items`, { data: { title } })
    expect(made.ok(), await made.text()).toBeTruthy()
    items.push(await made.json())
  }
  return { template, items }
}

test('the owner reads a report by its points’ names', async ({ page, request }) => {
  const { template, items } = await templateWithPoints(request, ['Застелить кровати', 'Помыть пол'])
  const prop = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  const task = await (
    await request.post(`${API_BASE}/cleaning`, { data: { property_id: prop.id, type: 'post_checkout', scheduled_date: futureDate(3) } })
  ).json()
  const { id: cleanerId } = await createTestCleaner(request)
  await request.post(`${API_BASE}/cleaning/${task.id}/assign`, { data: { cleaner_id: cleanerId } })
  await request.post(`${API_BASE}/cleaning/${task.id}/status`, { data: { target_status: 'in_progress' } })
  const filed = await request.post(`${API_BASE}/cleaning/${task.id}/report`, {
    data: {
      cleaner_id: cleanerId,
      photos: [],
      checklist: items.map((item, n) => ({ checklist_item_id: item.id, is_done: n === 0 })),
    },
  })
  expect(filed.ok(), await filed.text()).toBeTruthy()

  await page.goto(`/cleaning/${task.id}`)
  await page.getByRole('tab', { name: /report/i }).click()
  await expect(page.getByText('Застелить кровати')).toBeVisible()
  await expect(page.getByText('Помыть пол')).toBeVisible()
  await expect(page.getByText(/^Item \d+$/)).toHaveCount(0)
  await request.delete(`${API_BASE}/checklists/${template.id}`)
})

test('a template goes only after a yes; points move by buttons', async ({ page, request }) => {
  const { template } = await templateWithPoints(request, ['Первый', 'Второй'])
  await page.goto('/cleaning/checklists')
  await page.getByRole('button', { name: template.name }).click()
  await page.getByRole('button', { name: 'Move down: Первый' }).click()
  await expect
    .poll(async () => (await (await request.get(`${API_BASE}/checklists/${template.id}`)).json()).items.map((i: { title: string }) => i.title))
    .toEqual(['Второй', 'Первый'])

  await page.getByRole('button', { name: 'Delete template' }).first().click()
  const ask = page.getByRole('dialog', { name: `Delete the template «${template.name}»?` })
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect((await request.get(`${API_BASE}/checklists/${template.id}`)).ok()).toBeTruthy()
  await page.getByRole('button', { name: 'Delete template' }).first().click()
  await ask.getByRole('button', { name: 'Delete template' }).click()
  await expect.poll(async () => (await request.get(`${API_BASE}/checklists/${template.id}`)).status()).toBe(404)
})

test('the cleaner’s report has no photo field that sends nothing', async ({ page, request }) => {
  const prop = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  const task = await (
    await request.post(`${API_BASE}/cleaning`, { data: { property_id: prop.id, type: 'post_checkout', scheduled_date: futureDate(3) } })
  ).json()
  const { id: cleanerId } = await createTestCleaner(request)
  await request.post(`${API_BASE}/cleaning/${task.id}/assign`, { data: { cleaner_id: cleanerId } })
  await request.post(`${API_BASE}/cleaning/${task.id}/status`, { data: { target_status: 'in_progress' } })

  await page.goto(`/cleaner/${task.id}`)
  await page.getByRole('button', { name: /mark as done/i }).click()
  await expect(page.getByLabel('Notes')).toBeVisible()
  await expect(page.locator('input[type="file"]')).toHaveCount(0)
})
