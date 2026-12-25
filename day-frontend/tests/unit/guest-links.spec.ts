/**
 * A company's site lives at /<its address> and a flat's page at /<the address>/<the flat's code>,
 * beside Day's own pages (the owner chose this form on 9 Dec 2026). Three lists must name the
 * same pages of Day, or a company's address and a section of the cabinet take each other's place:
 * the app's (DAY_PAGES), the server's (RESERVED_SLUGS) and the web server's (nginx.conf).
 */

import { expect, test } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { CITIES, COMPLEXES, catalogHref, cityByName, cityLabel, complexBySlug } from '../../src/lib/cities'
import { DAY_PAGES, daySide, flatPath, guestLink, isCompanyPath, isGuestPage, sitePath } from '../../src/lib/guest-links'
import { languageOfPath } from '../../src/lib/language-path'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('the addresses of a site and of a flat', () => {
  expect(sitePath('munar')).toBe('/munar')
  expect(flatPath('munar', 'knz82cx')).toBe('/munar/knz82cx')
})

test('a path is a company only when no page of Day takes it', () => {
  for (const path of ['/munar', '/munar/', '/munar/knz82cx', '/auezov-city/abc1234']) {
    expect(isCompanyPath(path), path).toBe(true)
  }
  for (const path of ['/', '/bookings', '/bookings/today', '/properties/new', '/login', '/tma', '/g/abc', '/o/abc', '/me', '/me/profile', '/catalog', '/munar/knz82cx/more']) {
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
  expect(toGuests).toEqual(['catalog', 'en', 'g', 'guide', 'host', 'kk', 'me', 'o'])
  expect(DAY_PAGES.filter((page) => page !== 'tma' && !toCabinet.includes(page) && !toGuests.includes(page))).toEqual([])
  expect(toCabinet.filter((page) => toGuests.includes(page) || !DAY_PAGES.includes(page))).toEqual([])
})

test('a city is named in the guest’s language, a city Day does not know as its flats spell it', () => {
  expect(['ru-RU', 'kk-KZ', 'en-GB', 'de-DE'].map((locale) => cityLabel(' караганда ', locale).trim())).toEqual(['караганда', 'Қарағанды', 'Karaganda', 'Karaganda'])
  expect(cityLabel('Боровое', 'en-GB')).toBe('Боровое')
})

test('an address with a language gives the language and the page’s own address', () => {
  expect(languageOfPath('/en')).toEqual({ language: 'en', path: '/' })
  expect(languageOfPath('/kk/almaty/zhk-auezov-city')).toEqual({ language: 'kz', path: '/almaty/zhk-auezov-city' })
  // Never another site's address.
  expect(languageOfPath('/en//evil.example/x')).toEqual({ language: 'en', path: '/evil.example/x' })
  for (const path of ['/', '/almaty', '/english', '/kkk/abc1234', '/munar/en']) expect(languageOfPath(path), path).toBeNull()
})

test('an article is a guest page', () => {
  expect(isGuestPage('/guide/bez-moshennikov')).toBe(true)
  expect(isCompanyPath('/guide/bez-moshennikov')).toBe(false)
})

test('the guest’s cabinet is a guest page, and a company called «me…» still is a company', () => {
  for (const path of ['/me', '/me/profile', '/me/friends']) expect(isGuestPage(path), path).toBe(true)
  expect(isCompanyPath('/measure')).toBe(true)
  expect(isGuestPage('/measure/abc1234')).toBe(true)
  // The cabinet is the Mini App's shell (index.html, with the SDK), never guest.html.
  const nginx = read('../../nginx.conf')
  expect(nginx.slice(nginx.indexOf('location ~ ^/me(?:/|$) {'), nginx.indexOf('\n    }\n', nginx.indexOf('location ~ ^/me(?:/|$) {')))).toContain('try_files /index.html =404;')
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
  const names = (from: string, to: string) =>
    Object.fromEntries([...source.slice(source.indexOf(from), source.indexOf(to)).matchAll(/"([a-z-]+)": "([^"]+)"/g)].map((m) => [m[1], m[2]]))
  expect(names('CITY_PAGES = {', 'CITY_IN = {')).toEqual(Object.fromEntries(CITIES.map((city) => [city.slug, city.name])))
  // The heading's «в Алматы», whose space here does not break the line.
  expect(names('CITY_IN = {', 'CITY_KK = {')).toEqual(Object.fromEntries(CITIES.map((city) => [city.slug, city.inRu.replace(/\u00a0/g, ' ')])))
  expect(names('CITY_KK = {', 'RESERVED_SLUGS')).toEqual(Object.fromEntries(CITIES.map((city) => [city.slug, city.kk])))
  expect(source).toContain('frozenset(CITY_PAGES)')
  expect(CITIES.filter((city) => DAY_PAGES.includes(city.slug))).toEqual([])
})

test('the server tells of the same residential complexes, and a flat’s code is never one', () => {
  const told = JSON.parse(read('../../../day-backend/app/content/complexes.json')) as { city: string; slug: string; name: string }[]
  expect(told.map(({ city, slug, name }) => ({ city, slug, name }))).toEqual(COMPLEXES)
  for (const { city, slug } of COMPLEXES) {
    expect(CITIES.some((known) => known.slug === city)).toBe(true)
    // nginx knows a complex by this word, and a code by having no hyphen.
    expect(slug).toMatch(/^zhk-[a-z0-9-]+$/)
  }
  expect(complexBySlug('almaty', 'zhk-auezov-city')?.name).toBe('Auezov City')
  expect(complexBySlug('munar', 'zhk-auezov-city')).toBeNull()
})

test('a city of the list is shown on its own page, another by name, all on the first page', () => {
  const stay = { checkIn: '2026-12-20', checkOut: '2026-12-22', guests: 2 }
  expect(catalogHref('Алматы', null)).toBe('/almaty')
  expect(catalogHref(' алматы ', stay)).toBe('/almaty?in=2026-12-20&out=2026-12-22&guests=2')
  expect(catalogHref('Боровое', null)).toBe('/catalog?city=%D0%91%D0%BE%D1%80%D0%BE%D0%B2%D0%BE%D0%B5')
  expect(catalogHref(null, stay)).toBe('/?in=2026-12-20&out=2026-12-22&guests=2')
  expect(cityByName('Усть-Каменогорск')?.slug).toBe('oskemen')
})

test('search and AI robots get the server’s page; a chat’s robot alone gets a personal link’s', () => {
  const nginx = read('../../nginx.conf')
  const groups = Object.fromEntries(
    [...nginx.matchAll(/^\s*"~\*\(([^"]+)\)" (\d);$/gm)].map((m) => [m[2], m[1]]),
  )
  for (const robot of ['Googlebot/2.1', 'bingbot/2.0', 'YandexBot/3.0', 'GPTBot/1.1', 'OAI-SearchBot/1.0', 'ChatGPT-User/1.0',
    'ClaudeBot/1.0', 'Claude-User/1.0', 'Claude-SearchBot/1.0', 'PerplexityBot/1.0', 'Perplexity-User/1.0', 'Applebot/0.1',
    'meta-externalagent/1.1', 'Amazonbot/0.1', 'Bytespider', 'MistralAI-User/1.0', 'NewSearchBot/1.0', 'CCBot/2.0', 'DuckDuckBot/1.1', 'Google-InspectionTool/1.0']) {
    expect(new RegExp(groups['1'], 'i').test(robot), robot).toBe(false)
    expect(new RegExp(groups['2'], 'i').test(robot), robot).toBe(true)
  }
  // A person's browser, Yandex's own among them, gets the app.
  for (const browser of ['Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 YaBrowser/24.1', 'Mozilla/5.0 Chrome/131.0', 'Mozilla/5.0 (Linux; Android 9; CUBOT X19) Chrome/131.0 Mobile']) {
    expect(new RegExp(groups['2'], 'i').test(browser), browser).toBe(false)
  }
  const personal = nginx.slice(nginx.indexOf('location ~ ^/o/(?<link_code>'), nginx.indexOf('location ~ ^/g/'))
  expect(personal).toContain('if ($link_preview_robot = 1)')
  expect(personal).not.toMatch(/if \(\$link_preview_robot\)/)
})

test('a robot’s `if` holds only rewrites that always match, or the request stays in the `if` and is a 404', () => {
  const nginx = read('../../nginx.conf')
  const blocks = [...nginx.matchAll(/if \(\$(?:link_preview_robot|reader_page)[^)]*\) \{([^}]*)\}/g)].map((m) => m[1])
  expect(blocks).toHaveLength(8)
  for (const body of blocks) {
    expect(body).toMatch(/^\s*rewrite \^ \S+ last;\s*$/)
  }
})

test('a reader that names no robot and is no browser gets the text with the app in it, a browser the app alone', () => {
  const nginx = read('../../nginx.conf')
  const map = nginx.slice(nginx.indexOf('map "$link_preview_robot:$http_sec_fetch_mode" $reader_page {'))
  const rules = [...map.slice(0, map.indexOf('\n}\n')).matchAll(/"(~?)([^"]*)" (\/\w+);/g)].map((m) => ({ is: m[1] ? new RegExp(m[2]) : m[2], page: m[3] }))
  const page = (robot: number, fetchMode: string) => {
    const asked = `${robot}:${fetchMode}`
    return rules.find(({ is }) => (is instanceof RegExp ? is.test(asked) : is === asked))?.page ?? ''
  }
  expect([page(2, ''), page(1, ''), page(2, 'navigate')]).toEqual(['/__link_preview', '/__link_preview', '/__link_preview'])
  expect(page(0, '')).toBe('/__page_with_app')
  expect(page(0, 'navigate')).toBe('')
  // Every page of the robots' location but the personal link and the robots' files is there for such a reader too,
  // and without the API's answer it is the app.
  const asked = [...nginx.matchAll(/rewrite \^ \$reader_page\/(\w+)/g)].map((m) => m[1])
  const both = nginx.slice(nginx.indexOf('location ~ ^/__page_with_app/'), nginx.indexOf('location @guest_app'))
  const served = new RegExp(both.match(/location ~ (\S+) \{/)![1].replace('?<page_path>', ''))
  expect(new Set(asked)).toEqual(new Set(['c', 's', 'day', 'catalog', 'host']))
  for (const path of ['c/munar', 's/knz82cx', 'day/ru/almaty/zhk-auezov-city', 'day/kk', 'day/ru/guide/bez-moshennikov', 'catalog', 'host']) {
    expect(served.test(`/__page_with_app/${path}`), path).toBe(true)
  }
  expect(served.test('/__page_with_app/o/abc')).toBe(false)
  expect(both).toContain('error_page 404 410 429 500 502 503 504 =200 @guest_app;')
})

test('a personal link and a guest’s booking say noindex to everyone, and robots.txt forbids neither', () => {
  const nginx = read('../../nginx.conf')
  // A location ends at the first brace closed at its own depth.
  const block = (start: string) => nginx.slice(nginx.indexOf(start), nginx.indexOf('\n    }\n', nginx.indexOf(start)))
  for (const start of ['location ~ ^/o/(?<link_code>', 'location ~ ^/o/ {', 'location ~ ^/g/ {', 'location ~ ^/me(?:/|$) {']) {
    const location = block(start)
    expect(location, start).toContain('add_header X-Robots-Tag "noindex, nofollow" always;')
    // add_header in a location drops the server's own: they come back by the include.
    expect(location, start).toContain('include /etc/nginx/snippets/security-headers.conf;')
    // A file, not a fallback: a fallback is a new request, without these headers.
    expect(location, start).toMatch(/try_files \/(guest|index)\.html =404;/)
  }
  const robots = nginx.slice(nginx.indexOf('location = /robots.txt'), nginx.indexOf('location ~ ^/(?<robots_file>'))
  expect(robots).toContain('if ($day_side = cabinet)')
  expect(robots).toContain('return 200 "User-agent: *\\nDisallow: /\\n";')
  const backend = read('../../../day-backend/app/presentation/api/v1/link_preview.py')
  const served = backend.slice(backend.indexOf('async def robots_txt'), backend.indexOf('SITEMAP_FLATS ='))
  expect(served).not.toMatch(/Disallow/)
})

test('the admin is one of Day’s pages: no company site, no guest page', () => {
  expect(DAY_PAGES).toContain('admin')
  expect(isCompanyPath('/admin')).toBe(false)
  expect(isGuestPage('/admin/hosts')).toBe(false)
  // The word is no company's address on either side of the server.
  expect(read('../../../day-backend/app/domain/site/entities.py')).toContain('"admin"')
})
