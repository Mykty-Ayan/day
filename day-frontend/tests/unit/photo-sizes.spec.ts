/**
 * Guest pages load a photo at the width they show it: Day's own copies, Airbnb's resizing,
 * anything else as it is.
 */

import { expect, test } from '@playwright/test'
import { photoSrcSet, sizedPhoto } from '../../src/lib/photo-sizes'

const FLAT = 'https://files.example.com/day-uploads/properties/2b1f0c3e-6a4d-4c8e-9f10-0123456789ab/9e8d7c6b-5a49-4382-a1b0-fedcba987654.jpg'
const PRODUCT = 'https://files.example.com/day-uploads/products/2b1f0c3e-6a4d-4c8e-9f10-0123456789ab/9e8d7c6b-5a49-4382-a1b0-fedcba987654.png'

test('a stored listing photo has its copies beside it', () => {
  expect(sizedPhoto(FLAT, 720)).toBe(`${FLAT}.w720.webp`)
  expect(sizedPhoto(FLAT, 1200)).toBe(`${FLAT}.w1200.webp`)
  expect(photoSrcSet(FLAT)).toBe(`${FLAT}.w720.webp 720w, ${FLAT}.w1200.webp 1200w`)
})

test('a minibar product has the small copy only', () => {
  expect(sizedPhoto(PRODUCT, 720)).toBe(`${PRODUCT}.w720.webp`)
  expect(sizedPhoto(PRODUCT, 1200)).toBe(PRODUCT)
  expect(photoSrcSet(PRODUCT)).toBe(`${PRODUCT}.w720.webp 720w`)
})

test("Airbnb's CDN is asked for the width", () => {
  const url = 'https://a0.muscache.com/im/pictures/hosting/abc.jpeg?im_w=1440&im_format=avif'
  expect(sizedPhoto(url, 720)).toBe('https://a0.muscache.com/im/pictures/hosting/abc.jpeg?im_w=720')
  expect(sizedPhoto('https://a0.muscache.com/im/pictures/x.jpg', 1200)).toBe('https://a0.muscache.com/im/pictures/x.jpg?im_w=1200')
})

test('any other photo is used as it is', () => {
  for (const url of [
    'https://example.com/munar-cover.jpg',
    'https://notmuscache.com/x.jpg',
    // A private check-in photo, signed: no copies, and its signature must stay whole.
    'https://files.example.com/day-uploads/checkin/2b1f0c3e-6a4d-4c8e-9f10-0123456789ab/9e8d7c6b-5a49-4382-a1b0-fedcba987654.jpg?X-Amz-Signature=1',
    // A copy is not copied again.
    `${FLAT}.w720.webp`,
    'not a url',
  ]) {
    expect(sizedPhoto(url, 720)).toBe(url)
    expect(photoSrcSet(url)).toBeUndefined()
  }
})
