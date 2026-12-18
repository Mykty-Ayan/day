/** A drag down closes a full-screen photo (the owner, 19 Dec): when it counts, when it is the photos' strip's. */

import { expect, test } from '@playwright/test'
import { swipeAxis, swipeVerdict } from '../../src/lib/swipe-down'

test('a long drag down closes', () => {
  expect(swipeVerdict(5, 140, 600)).toBe('close')
})

test('a short, slow drag down springs back', () => {
  expect(swipeVerdict(0, 60, 600)).toBe('back')
})

test('a quick flick closes after a short way', () => {
  expect(swipeVerdict(0, 50, 80)).toBe('close')
  // Too short to be a flick at any speed.
  expect(swipeVerdict(0, 15, 10)).toBe('back')
})

test('a drag to the side is the strip\'s', () => {
  expect(swipeVerdict(150, 40, 200)).toBe('not-mine')
  expect(swipeAxis(30, 12)).toBe('other')
})

test('a drag up does nothing', () => {
  expect(swipeVerdict(0, -200, 200)).toBe('not-mine')
  expect(swipeAxis(0, -30)).toBe('other')
})

test('the direction waits for about 10 px', () => {
  expect(swipeAxis(2, 6)).toBe('wait')
  expect(swipeAxis(2, 12)).toBe('down')
})

test('on a pinch-zoomed page no drag is ours', () => {
  expect(swipeVerdict(0, 200, 300, true)).toBe('not-mine')
  expect(swipeAxis(0, 40, true)).toBe('other')
})
