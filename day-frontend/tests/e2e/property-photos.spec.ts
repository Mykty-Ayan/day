import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { createTestProperty, API_BASE } from '../fixtures/test-data'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

interface Photo {
  id: string
  url: string
  audience: 'public' | 'guest'
  sort_order: number
  is_cover: boolean
}

async function photosOf(request: APIRequestContext, propertyId: string): Promise<Photo[]> {
  const res = await request.get(`${API_BASE}/properties/${propertyId}`)
  return (await res.json()).photos
}

/**
 * The picture of a photo on the page: the image whose source is the URL the API gave.
 * A check-in photo's URL is signed anew on every request, so only the part before `?` is compared.
 */
function photoImage(page: Page, photo: Photo): Locator {
  // The cover shows twice, at the top and among the photos: the strip's is the last.
  return page.locator(`img[src^="${photo.url.split('?')[0]}"]`).last()
}

test.describe('Property Photos - E2E', () => {
  let propertyIdsToCleanup: string[] = []

  // Create a small test image for upload tests
  const TEST_IMAGES_DIR = path.join(__dirname, '..', 'fixtures', 'images')
  const TEST_IMAGE_PATH = path.join(TEST_IMAGES_DIR, 'test-photo.png')
  const TEST_IMAGE_2_PATH = path.join(TEST_IMAGES_DIR, 'test-photo-2.png')

  test.beforeAll(async () => {
    // Create test image directory and two minimal PNG files
    if (!fs.existsSync(TEST_IMAGES_DIR)) {
      fs.mkdirSync(TEST_IMAGES_DIR, { recursive: true })
    }
    if (!fs.existsSync(TEST_IMAGE_PATH)) {
      // Minimal valid 1x1 PNG
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      )
      fs.writeFileSync(TEST_IMAGE_PATH, png)
    }
    if (!fs.existsSync(TEST_IMAGE_2_PATH)) {
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
        'base64',
      )
      fs.writeFileSync(TEST_IMAGE_2_PATH, png)
    }
  })

  test.afterEach(async ({ request }) => {
    for (const id of propertyIdsToCleanup) {
      try {
        await request.delete(`${API_BASE}/properties/${id}`)
      } catch {
        // best-effort
      }
    }
    propertyIdsToCleanup = []
  })

  async function createPropertyViaApi(
    request: import('@playwright/test').APIRequestContext,
  ) {
    const data = createTestProperty()
    const res = await request.post(`${API_BASE}/properties`, { data })
    const body = await res.json()
    propertyIdsToCleanup.push(body.id)
    return body
  }

  test('upload photos to property', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)

    await page.goto(`/properties/${prop.id}?tab=photos`)

    // The "Add photos" tile of the gallery holds a hidden file input
    await page.locator('#add-photos').setInputFiles(TEST_IMAGE_PATH)
    await expect(page.getByText('Photos added: 1')).toBeVisible()

    // The photo is saved and the gallery shows it
    const photos = await photosOf(request, prop.id)
    expect(photos).toHaveLength(1)
    await expect(photoImage(page, photos[0])).toBeVisible()
  })

  test('upload multiple photos', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)

    await page.goto(`/properties/${prop.id}?tab=photos`)

    await page.locator('#add-photos').setInputFiles([TEST_IMAGE_PATH, TEST_IMAGE_2_PATH])
    await expect(page.getByText('Photos added: 2')).toBeVisible()

    // Both photos are saved and the gallery shows both
    const photos = await photosOf(request, prop.id)
    expect(photos).toHaveLength(2)
    for (const photo of photos) {
      await expect(photoImage(page, photo)).toBeVisible()
    }
  })

  test('the photos are arranged on the flat page: the first one is the cover', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)
    const urls = new Map<string, string>()
    const add = async (name: string, isCover = false) => {
      const url = `https://cdn.example.com/${name}.jpg`
      const { id } = await (await request.post(`${API_BASE}/properties/${prop.id}/photos`, { data: { url, is_cover: isCover } })).json()
      urls.set(id, url)
      return id as string
    }
    const a = await add('a', true)
    const b = await add('b')
    const c = await add('c')
    // As guests see them: the cover first, then by order.
    const shown = async () =>
      (await photosOf(request, prop.id))
        .sort((x, y) => Number(y.is_cover) - Number(x.is_cover) || x.sort_order - y.sort_order)
        .map((photo) => photo.id)
    // The page redraws the list a moment after the server has it: a button found before that
    // is the same node a place further on («photo 2» turns «photo 3»), so wait for both.
    const onPage = () =>
      page.getByRole('listitem', { name: /^Photo \d+$/ }).locator('img').evaluateAll((imgs) => imgs.map((img) => (img as HTMLImageElement).src))
    const arranged = async (order: string[]) => {
      await expect.poll(shown).toEqual(order)
      await expect.poll(onPage).toEqual(order.map((id) => urls.get(id)))
    }
    const click = async (name: string) => {
      await page.getByRole('button', { name, exact: true }).click()
      await expect(page.getByRole('button', { name, exact: true })).toBeEnabled()
    }

    await page.goto(`/properties/${prop.id}?tab=photos`)
    await expect(page.getByRole('listitem', { name: 'Photo 1', exact: true }).getByText('Cover')).toBeVisible()

    await click('Make photo 3 the cover')
    await arranged([c, a, b])
    await click('Move photo 2 later')
    await arranged([c, b, a])
    // Moved to the front, a photo becomes the cover.
    await click('Move photo 2 earlier')
    await arranged([b, c, a])
    const covers = (await photosOf(request, prop.id)).filter((photo) => photo.is_cover)
    expect(covers.map((photo) => photo.id)).toEqual([b])

    // Deleting the cover asks first and says the next one takes its place.
    await page.getByRole('button', { name: 'Delete photo 1', exact: true }).click()
    await expect(page.getByText('The next one becomes the cover.')).toBeVisible()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(shown).toEqual([c, a])
  })

  test('delete check-in photo', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)

    await page.goto(`/properties/${prop.id}?tab=photos`)

    // Only a check-in photo can be deleted on this page: the gallery has no delete button
    await page
      .getByTestId('check-in-path')
      .locator('label', { hasText: 'Add a photo or video' })
      .locator('input[type="file"]')
      .setInputFiles(TEST_IMAGE_PATH)
    await expect(page.getByText('Photos added: 1')).toBeVisible()
    const [photo] = await photosOf(request, prop.id)
    expect(photo.audience).toBe('guest')
    await expect(photoImage(page, photo)).toBeVisible()

    // The trash button asks for confirmation
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const dialog = page
      .getByRole('heading', { name: 'Delete the photo or video?' })
      .locator('xpath=ancestor::div[contains(@class, "rounded-2xl")][1]')
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()

    await expect(photoImage(page, photo)).toHaveCount(0)
    expect(await photosOf(request, prop.id)).toHaveLength(0)
  })

  test('a lock video goes beside the door code, private like the check-in photos', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)
    await page.goto(`/properties/${prop.id}?tab=photos`)

    // The smallest MP4 the server takes: the "ftyp" box with an MP4 brand.
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(32)])
    await page
      .getByTestId('check-in-door')
      .locator('input[type="file"]')
      .setInputFiles({ name: 'lock.mp4', mimeType: 'video/mp4', buffer: mp4 })
    await expect(page.getByText('Photos added: 1')).toBeVisible()
    const [video] = (await photosOf(request, prop.id)) as (Photo & { kind: string; section: string })[]
    expect([video.audience, video.kind, video.section]).toEqual(['guest', 'video', 'door'])
    expect(video.url).toContain('X-Amz-Signature')
    await expect(page.getByTestId('check-in-door').locator('video')).toHaveCount(1)
    await expect(page.getByTestId('check-in-path').locator('video')).toHaveCount(0)
  })

  test('photo gallery displays on detail page', async ({ page, request, playwright, authTokens }) => {
    const prop = await createPropertyViaApi(request)

    // Add a photo straight through the API. The shared `request` context sends JSON
    // headers, which break a multipart body, so this one has only the token
    const upload = await playwright.request.newContext({
      extraHTTPHeaders: { Authorization: `Bearer ${authTokens.access_token}` },
    })
    try {
      const res = await upload.post(`${API_BASE}/properties/${prop.id}/photos/upload`, {
        multipart: {
          file: { name: 'test-photo.png', mimeType: 'image/png', buffer: fs.readFileSync(TEST_IMAGE_PATH) },
          sort_order: '0',
          is_cover: 'true',
          audience: 'public',
        },
      })
      expect(res.ok()).toBeTruthy()
    } finally {
      await upload.dispose()
    }
    const [photo] = await photosOf(request, prop.id)

    await page.goto(`/properties/${prop.id}?tab=photos`)

    // The gallery shows the photo, after the "Add photos" tile
    await expect(photoImage(page, photo)).toBeVisible()
    await expect(page.getByText('Add photos')).toBeVisible()
  })
})
