/**
 * Every booking source of the type is named in each language, in the filters and in the
 * Today ring. Hand-copied lists drift: a source added to the type must reach all of them.
 */

import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const sources = [...read('../../src/types/booking.ts').match(/export type BookingSource = ([^\n]+)/)![1].matchAll(/'(\w+)'/g)].map((m) => m[1])

test('the catalogue is a source of the type, and each source is named in every language', () => {
  expect(sources).toContain('catalog')
  for (const lang of ['ru', 'en', 'kz']) {
    const named = JSON.parse(read(`../../src/locales/${lang}/translation.json`)).bookings.sources
    expect(sources.filter((s) => !named[s]), lang).toEqual([])
  }
  expect(JSON.parse(read('../../src/locales/ru/translation.json')).bookings.sources.catalog).toBe('Каталог Day')
})

test('the lists where the host filters by source carry every source', () => {
  for (const file of ['../../src/components/booking/BookingEditSheet.tsx', '../../src/pages/bookings/BookingListPage.tsx']) {
    const list = read(file).match(/const SOURCES: BookingSource\[\] = \[([^\]]+)\]/)![1]
    expect(sources.filter((s) => !list.includes(`'${s}'`)), file).toEqual([])
  }
  expect(read('../../src/components/analytics/AnalyticsFilters.tsx')).toContain("value: 'catalog'")
  expect(read('../../src/components/property/GanttChart.tsx')).toContain("catalog: 'bookings.sources.catalog'")
})

test('the host picks no catalogue source by hand: the server sets it', () => {
  expect(read('../../src/pages/bookings/CreateBookingPage.tsx')).not.toContain("'catalog'")
  expect(read('../../src/pages/miniapp/new-booking.ts')).not.toContain("'catalog'")
})
