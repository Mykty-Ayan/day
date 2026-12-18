/**
 * The guest's cabinet: which sign-in answer asks for the number, how long the wait for it lasts,
 * and what a stay's chip says.
 */

import { AxiosError } from 'axios'
import { expect, test } from '@playwright/test'
import { botLink, holdEnds, hourRange, isNoPhone, stayChip, waitForNumber } from '../../src/lib/guest-me'

const answer = (status: number, data: unknown) =>
  new AxiosError('x', undefined, undefined, undefined, { status, data, statusText: '', headers: {}, config: {} as never })

test('only the 404 no_phone asks for the number', () => {
  expect(isNoPhone(answer(404, { detail: { code: 'no_phone' } }))).toBe(true)
  expect(isNoPhone(answer(404, { detail: 'Not found' }))).toBe(false)
  expect(isNoPhone(answer(401, { detail: { code: 'no_phone' } }))).toBe(false)
  expect(isNoPhone(new Error('network'))).toBe(false)
})

// A clock that only moves when the loop sleeps.
function fakeClock() {
  const clock = { now: 0, sleep: async (ms: number) => void (clock.now += ms) }
  return clock
}

test('the wait signs in again every second and stops at the first success', async () => {
  const clock = fakeClock()
  const at: number[] = []
  const signedIn = await waitForNumber(async () => (at.push(clock.now), at.length === 3), clock.sleep)
  expect(signedIn).toBe(true)
  expect(at).toEqual([1000, 2000, 3000])
})

test('the wait gives up after 20 seconds', async () => {
  const clock = fakeClock()
  let tries = 0
  const signedIn = await waitForNumber(async () => (tries++, false), clock.sleep)
  expect(signedIn).toBe(false)
  expect(tries).toBe(20)
  expect(clock.now).toBe(20_000)
})

test('the wait stops when the screen is gone', async () => {
  const clock = fakeClock()
  let tries = 0
  const signedIn = await waitForNumber(async () => (tries++, false), clock.sleep, () => clock.now >= 2000)
  expect(signedIn).toBe(false)
  expect(tries).toBe(1)
})

test('a stay says what it waits for', () => {
  expect(stayChip('waiting_deposit', '14:30')).toEqual({ tone: 'warn', key: 'guestMe.stateWaitingUntil', params: { until: '14:30' } })
  expect(stayChip('waiting_deposit', null)).toEqual({ tone: 'warn', key: 'guestMe.stateWaiting' })
  expect(stayChip('confirmed', null)?.key).toBe('guestMe.stateConfirmed')
  expect(stayChip('paid', null)?.tone).toBe('ok')
  expect(stayChip('past', null)?.key).toBe('guestMe.statePast')
  // A state this page does not know shows no chip, not a raw key.
  expect(stayChip('refunded' as never, null)).toBeNull()
})

test('a hold ends at a time today, and with the date another day', () => {
  const label = (iso: string) => `d:${iso}`
  expect(holdEnds('2026-12-17T14:30:00', '2026-12-17', label)).toBe('14:30')
  expect(holdEnds('2026-12-18T09:05:00', '2026-12-17', label)).toBe('d:2026-12-18, 09:05')
  expect(holdEnds(null, '2026-12-17', label)).toBeNull()
})

test('the bot’s links, or none while it is off', () => {
  expect(botLink('day_guest_bot')).toBe('https://t.me/day_guest_bot?start=g')
  expect(botLink(null)).toBeNull()
})

test('a stay by the hour reads its times from the string, also past midnight', () => {
  expect(hourRange('2026-12-18T15:00:00', '2026-12-18T18:00:00')).toBe('15:00–18:00')
  expect(hourRange('2026-12-18T22:00:00', '2026-12-19T01:00:00')).toBe('22:00–01:00')
})
