/**
 * A company's site lives at /<its address> and a flat's page at /<the address>/<the flat's code>,
 * beside Day's own pages (the owner chose this form on 9 Dec 2026). Three lists must name the
 * same pages of Day, or a company's address and a section of the cabinet take each other's place:
 * the app's (DAY_PAGES), the server's (RESERVED_SLUGS) and the web server's (nginx.conf).
 */

import { expect, test } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { CITIES, catalogHref, cityByName } from '../../src/lib/cities'
import { DAY_PAGES, daySide, flatPath, guestLink, isCompanyPath, sitePath } from '../../src/lib/guest-links'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('the addresses of a site and of a flat', () => {
  expect(sitePath('munar')).toBe('/munar')
  expect(flatPath('munar', 'knz82cx')).toBe('/munar/knz82cx')
})

test('a path is a company only when no page of Day takes it', () => {
  for (const path of ['/munar', '/munar/', '/munar/knz82cx', '/auezov-city/abc1234']) {
    expect(isCompanyPath(path), path).toBe(true)
  }
  for (const path of ['/', '/bookings', '/bookings/today', '/properties/new', '/login', '/tma', '/g/abc', '/o/abc', '/catalog', '/munar/knz82cx/more']) {
    expect(isCompanyPath(path), path).toBe(false)
  }
})

test('every section of the app is one of Day’s pages', () => {
  const sections = readdirSync(new URL('../../src/routes', import.meta.url))
    .map((name) => name.replace(/\.tsx$/, ''))
    .filter((name) => !['__root', 'index', '$company'].includes(name))
  expect(sections.filter((name) => !DAY_PAGES.includes(name))).toEqual([])
})

test('the server lets no company take the address of one of Day’s pages', () => {
  const source = read('../../../day-backend/app/domain/site/entities.py')
  const reserved = source.slice(source.indexOf('RESERVED_SLUGS'), source.indexOf('COLOR ='))
  // An address is three letters at least: the server need not name /g and /o.
  const missing = DAY_PAGES.filter((page) => page.length >= 3 && !reserved.includes(`"${page}"`))
  expect(missing).toEqual([])
})

test('the web server keeps Day’s pages off the guest shell', () => {
  const lists = [...read('../../nginx.conf').matchAll(/\(\?!\(\?:([a-z|-]+)\)/g)].map((m) => m[1].split('|'))
  expect(lists).toHaveLength(3)
  for (const list of lists) {
    expect(DAY_PAGES.filter((page) => !list.includes(page))).toEqual([])
  }
})

test('each of Day’s pages has its side: the cabinet’s, the guests’ or, for the Mini App, both', () => {
  const nginx = read('../../nginx.conf')
  const side = (from: string) => nginx.match(new RegExp(`"~\\^${from}:/\\(\\?:([a-z|-]+)\\)`))![1].split('|')
  const toCabinet = side('guest')
  const toGuests = side('cabinet')
  expect(toGuests).toEqual(['catalog', 'g', 'host', 'o'])
  expect(DAY_PAGES.filter((page) => page !== 'tma' && !toCabinet.includes(page) && !toGuests.includes(page))).toEqual([])
  expect(toCabinet.filter((page) => toGuests.includes(page) || !DAY_PAGES.includes(page))).toEqual([])
})

test('the cabinet copies a guest page on the guests’ address', () => {
  expect(guestLink('/munar/knz82cx', 'https://app.day.kz', 'https://day.day.kz')).toBe('https://day.day.kz/munar/knz82cx')
  expect(guestLink('/munar', 'http://localhost:3000', '')).toBe('http://localhost:3000/munar')
})

test('which address this is, once both are set', () => {
  const [guests, cabinet] = ['https://day.day.kz', 'https://app.day.kz']
  expect(daySide(guests, guests, cabinet)).toBe('guest')
  expect(daySide(cabinet, guests, cabinet)).toBe('cabinet')
  expect(daySide('http://localhost:3000', guests, cabinet)).toBeNull()
  expect(daySide(guests, guests, '')).toBeNull()
})

test('the server knows the same cities, and lets no company take a city’s word', () => {
  const source = read('../../../day-backend/app/domain/site/entities.py')
  const block = source.slice(source.indexOf('CITY_PAGES = {'), source.indexOf('RESERVED_SLUGS'))
  const server = Object.fromEntries([...block.matchAll(/"([a-z-]+)": "([^"]+)"/g)].map((m) => [m[1], m[2]]))
  expect(server).toEqual(Object.fromEntries(CITIES.map((city) => [city.slug, city.name])))
  expect(source).toContain('frozenset(CITY_PAGES)')
  expect(CITIES.filter((city) => DAY_PAGES.includes(city.slug))).toEqual([])
})

test('a city of the list is shown on its own page, another by name, all on the first page', () => {
  const stay = { checkIn: '2026-12-20', checkOut: '2026-12-22', guests: 2 }
  expect(catalogHref('Алматы', null)).toBe('/almaty')
  expect(catalogHref(' алматы ', stay)).toBe('/almaty?in=2026-12-20&out=2026-12-22&guests=2')
  expect(catalogHref('Боровое', null)).toBe('/catalog?city=%D0%91%D0%BE%D1%80%D0%BE%D0%B2%D0%BE%D0%B5')
  expect(catalogHref(null, stay)).toBe('/?in=2026-12-20&out=2026-12-22&guests=2')
  expect(cityByName('Усть-Каменогорск')?.slug).toBe('oskemen')
})
