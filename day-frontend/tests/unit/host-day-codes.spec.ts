/**
 * A Day code on the host's page: what state it shows, what stands at the end of its row (the owner's switch,
 * a switch that cannot be turned on, the manager's «the owner decides»), and what a refused change means.
 */

import { expect, test } from '@playwright/test'
import { discountWords, hostDayControl, hostDayState, joinFailure } from '../../src/lib/day-promo-codes'

const code = (over: Partial<{ is_active: boolean; expired: boolean; joined: boolean }> = {}) => ({
  is_active: true,
  expired: false,
  joined: false,
  ...over,
})

test('a code is working, expired or off; off wins over expired', () => {
  expect(hostDayState(code())).toBe('working')
  expect(hostDayState(code({ expired: true }))).toBe('expired')
  expect(hostDayState(code({ is_active: false }))).toBe('off')
  expect(hostDayState(code({ is_active: false, expired: true }))).toBe('off')
})

test('the owner switches a working code, and cannot join one that is off or expired', () => {
  expect(hostDayControl(code(), true)).toBe('switch')
  expect(hostDayControl(code({ is_active: false }), true)).toBe('blocked')
  expect(hostDayControl(code({ expired: true }), true)).toBe('blocked')
})

test('a company that joined can always leave, whatever the code is', () => {
  expect(hostDayControl(code({ joined: true }), true)).toBe('switch')
  expect(hostDayControl(code({ joined: true, is_active: false }), true)).toBe('switch')
  expect(hostDayControl(code({ joined: true, expired: true }), true)).toBe('switch')
})

test('a manager never gets a switch', () => {
  for (const over of [{}, { joined: true }, { is_active: false }, { expired: true }]) {
    expect(hostDayControl(code(over), false)).toBe('owner')
  }
})

test('the discount in a sentence has no minus', () => {
  expect(discountWords('−7 %')).toBe('7 %')
  expect(discountWords('−3 000 ₸')).toBe('3 000 ₸')
  expect(discountWords('7 %')).toBe('7 %')
})

test('409 is a code that stopped working, 403 a role that is not the owner’s, anything else a failure', () => {
  const status = (n: number) => Object.assign(new Error('x'), { isAxiosError: true, response: { status: n } })
  expect(joinFailure(status(409))).toBe('closed')
  expect(joinFailure(status(403))).toBe('owner')
  expect(joinFailure(status(500))).toBe('failed')
  expect(joinFailure(new Error('offline'))).toBe('failed')
})
