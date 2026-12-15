/**
 * One way to write a day in the Mini App: a booking card had «24 нояб.», «26 нояб» and «13 дек»
 * side by side, from two formatters.
 */

import { expect, test } from '@playwright/test'
import { formatDay, formatDayMonth } from '../../src/pages/miniapp/format'

test('a day is written one way, without a dot or a leading zero', () => {
  for (const day of ['2026-11-24T12:00:00', '2026-12-05T12:00:00', '2027-01-13T12:00:00']) {
    for (const language of ['ru', 'kz', 'en']) {
      expect(formatDay(day, language)).toBe(formatDayMonth(day, language))
    }
  }
  expect(formatDay('2026-11-24T12:00:00', 'ru')).not.toContain('.')
  expect(formatDay('2026-12-05T12:00:00', 'ru')).toMatch(/^5 /)
})
