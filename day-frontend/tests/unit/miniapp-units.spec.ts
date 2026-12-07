/**
 * The Mini App's properties tab: each property free tonight or busy until when,
 * in the company's order; one tonight's search leaves out goes last, with no state.
 */

import { expect, test } from '@playwright/test'
import type { Availability } from '../../src/api/miniapp'
import { unitRows } from '../../src/pages/miniapp/units'
import type { Property } from '../../src/types/property'

const unit = (id: string, internal_name: string, status: Property['status'] = 'active') =>
  ({ id, internal_name, name: `Flat ${internal_name}`, status }) as Property

const tonight = {
  check_in: '2026-12-04',
  check_out: '2026-12-05',
  rental_mode: 'daily',
  items: [{ property_id: 'p28', internal_name: '28', position: 2 }, { property_id: 'p104', internal_name: '104', position: 4 }],
  busy: [{ property_id: 'p89', internal_name: '89', position: 0, busy_until: '2026-12-06T12:00:00' }],
} as unknown as Availability

test('free and busy tonight, in the company order; the rest last by number; archived ones gone', () => {
  const rows = unitRows(
    [unit('p104', '104'), unit('h7', '7'), unit('p28', '28'), unit('p89', '89'), unit('old', '1', 'archived'), unit('h12', '12')],
    tonight,
  )
  expect(rows.map((row) => [row.unit.internal_name, row.state])).toEqual([
    ['89', { free: false, until: '2026-12-06T12:00:00' }],
    ['28', { free: true }],
    ['104', { free: true }],
    ['7', null],
    ['12', null],
  ])
})

test('before tonight is read, every property is listed by number with no state', () => {
  expect(unitRows([unit('b', '10'), unit('a', '9')], undefined).map((row) => [row.unit.internal_name, row.state])).toEqual([
    ['9', null],
    ['10', null],
  ])
})
