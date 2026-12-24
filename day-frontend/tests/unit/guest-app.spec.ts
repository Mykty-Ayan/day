/**
 * The guests' app: where `/me?go=<path>` may lead, which language a page opens in, and the web server's log
 * that keeps a guest's page code out of `go=` as it does out of `/g/<code>`.
 */

import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { goPath, inGuestApp } from '../../src/lib/guest-app'
import { startLanguage } from '../../src/lib/public-stay'

const ORIGIN = 'https://day.example.com'
const go = (raw: string | null) => goPath(raw, ORIGIN)

test('the pages the bot’s buttons lead to are let through, with their query', () => {
  expect(go('/')).toBe('/')
  expect(go('/catalog')).toBe('/catalog')
  expect(go('/almaty')).toBe('/almaty')
  expect(go('/munar?promo=LETO')).toBe('/munar?promo=LETO')
  expect(go('/munar/knz82cx?in=2027-01-18&out=2027-01-20&guests=2&promo=LETO')).toBe('/munar/knz82cx?in=2027-01-18&out=2027-01-20&guests=2&promo=LETO')
  expect(go('/g/abcdefghjkmnpqrs')).toBe('/g/abcdefghjkmnpqrs')
  expect(go('/me')).toBe('/me')
  expect(go('/me/profile')).toBe('/me/profile')
  expect(go('/auezov-city/abc1234')).toBe('/auezov-city/abc1234')
})

test('an address that leaves the site, or hides where it goes, is refused', () => {
  for (const raw of [
    '//evil.com',
    '//evil.com/munar',
    '/\\evil.com',
    '/%5Cevil.com',
    '/%2F%2Fevil.com',
    '/munar//abc',
    'https://evil.com/',
    'https://day.example.com/munar',
    'javascript:alert(1)',
    'munar',
    '/\tevil.com',
    '/mun\nar',
    '/munar\u0000',
    '',
    null,
  ]) {
    expect(go(raw), String(raw)).toBeNull()
  }
})

test('a page of the host’s cabinet is refused', () => {
  for (const raw of ['/bookings', '/bookings/today', '/login', '/register', '/host', '/properties/new', '/settings', '/tma', '/o/abc', '/site', '/g', '/catalog/x', '/munar/abc/more', '/me/a/b']) {
    expect(go(raw), raw).toBeNull()
  }
})

test('the move happens once: a cabinet address does not carry its own go on', () => {
  expect(go('/me?go=/me?go=/g/abc')).toBe('/me')
  expect(go('/me/profile?go=/x&a=1')).toBe('/me/profile?a=1')
})

test('a page is not the guests’ app until /me says so', () => {
  expect(inGuestApp()).toBe(false)
})

test('a page opens in the picked language, then the account’s, Telegram’s, the browser’s', () => {
  const none = { saved: null, account: null, telegram: null, browser: null }
  expect(startLanguage({ saved: 'en', account: 'kz', telegram: 'ru', browser: 'de-DE' })).toBe('en')
  expect(startLanguage({ ...none, account: 'kz', telegram: 'ru', browser: 'de-DE' })).toBe('kz')
  expect(startLanguage({ ...none, telegram: 'kk', browser: 'de-DE' })).toBe('kz')
  expect(startLanguage({ ...none, telegram: 'ru', browser: 'de-DE' })).toBe('ru')
  // Telegram's language the page has not got: the browser's, then English.
  expect(startLanguage({ ...none, telegram: 'fr', browser: 'de-DE' })).toBe('de')
  expect(startLanguage({ ...none, telegram: 'fr', browser: 'fr-FR' })).toBe('en')
  // An account language the page does not know (a value from the future) is skipped.
  expect(startLanguage({ ...none, account: 'xx', telegram: 'kk' })).toBe('kz')
  // Outside the app the caller passes no account or Telegram: the browser’s alone, as before.
  expect(startLanguage({ ...none, browser: 'kk-KZ' })).toBe('kz')
})

// The log's two maps, as the web server runs them: the first pattern that matches cuts the address after its group.
const nginx = readFileSync(new URL('../../nginx.conf', import.meta.url), 'utf8')
function masker(variable: string) {
  const block = nginx.slice(nginx.indexOf(`map ${variable} `), nginx.indexOf('\n}\n', nginx.indexOf(`map ${variable} `)))
  const rules = [...block.matchAll(/"~(.+)" "\$\{(\w+)\}\*\*\*";/g)].map((m) => ({ pattern: new RegExp(m[1]), group: m[2] }))
  expect(rules.length).toBeGreaterThan(0)
  return (value: string) => {
    for (const { pattern, group } of rules) {
      const found = value.match(pattern)
      if (found) return `${found.groups![group]}***`
    }
    return value
  }
}

test('the access log masks a guest’s page code, also inside the bot’s go=', () => {
  const uri = masker('$request_uri')
  expect(uri('/g/abcdefghjkmnpqrs')).toBe('/g/***')
  expect(uri('/o/abcdefghjkmnpqrs?mine=1')).toBe('/o/***')
  expect(uri('/me?go=/g/abcdefghjkmnpqrs')).toBe('/me?go=/g/***')
  expect(uri('/me?go=%2Fg%2Fabcdefghjkmnpqrs')).toBe('/me?go=%2Fg%2F***')
  expect(uri('/me?go=%2fo%2fabcdefghjkmnpqrs&x=1')).toBe('/me?go=%2fo%2f***')
  expect(uri('/me?lang=ru&go=%2Fg%2Fabcdefghjkmnpqrs')).toBe('/me?lang=ru&go=%2Fg%2F***')
  expect(uri('/me/profile?go=/g/abcdefghjkmnpqrs')).toBe('/me/profile?go=/g/***')
  // Pages with no code of their own stay readable.
  expect(uri('/me?go=/munar?promo=LETO')).toBe('/me?go=/munar?promo=LETO')
  expect(uri('/me?go=%2Falmaty')).toBe('/me?go=%2Falmaty')
  expect(uri('/me')).toBe('/me')
  expect(uri('/munar/knz82cx')).toBe('/munar/knz82cx')
  // The secret of the sticker in a flat, and what follows it.
  expect(uri('/munar/knz82cx?nfc=s0123456789abcdef')).toBe('/munar/knz82cx?nfc=***')
  expect(uri('/munar/knz82cx?promo=LETO&qr=s0123456789abcdef')).toBe('/munar/knz82cx?promo=LETO&qr=***')
  expect(uri('/munar/knz82cx?nfc=s0123456789abcdef&qr=s0123456789abcdef')).toBe('/munar/knz82cx?nfc=***')
  expect(uri('/munar/knz82cx?promo=LETO')).toBe('/munar/knz82cx?promo=LETO')
  // A company called «g…» is no guest page.
  expect(uri('/gold/abc1234')).toBe('/gold/abc1234')
})

test('the referer is masked the same way', () => {
  const referer = masker('$http_referer')
  expect(referer('https://day.example.com/g/abcdefghjkmnpqrs')).toBe('https://day.example.com/g/***')
  expect(referer('https://day.example.com/me?go=%2Fg%2Fabcdefghjkmnpqrs')).toBe('https://day.example.com/me?go=%2Fg%2F***')
  expect(referer('https://day.example.com/me?go=/o/abcdefghjkmnpqrs')).toBe('https://day.example.com/me?go=/o/***')
  expect(referer('https://day.example.com/munar/knz82cx?nfc=s0123456789abcdef')).toBe('https://day.example.com/munar/knz82cx?nfc=***')
  expect(referer('https://day.example.com/me?go=/munar')).toBe('https://day.example.com/me?go=/munar')
  expect(referer('https://day.example.com/munar')).toBe('https://day.example.com/munar')
})
