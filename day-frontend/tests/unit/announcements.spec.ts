/**
 * The announcements page's own rules, as pure functions: the counter the way the server counts,
 * the night hours of Almaty, the words of the confirmation and a sentence for every refusal.
 */

import { readFileSync } from 'node:fs'
import { AxiosError } from 'axios'
import { expect, test } from '@playwright/test'
import i18next from 'i18next'
import {
  almatyClock,
  countedLength,
  ERROR_CODES,
  FOOTER_RESERVE,
  formOf,
  isNight,
  limitFor,
  normaliseText,
  overBy,
  problemOf,
  sameBody,
  toBody,
  withKind,
} from '../../src/lib/announcements'

const strings = (lang: string) => JSON.parse(readFileSync(new URL(`../../src/locales/${lang}/translation.json`, import.meta.url), 'utf8'))

test('the counter counts UTF-16 units, trims, joins line breaks and keeps the longest footer free', () => {
  expect(FOOTER_RESERVE).toBe(2 + 'Жаңалықтарды жібермеу: /stop'.length)
  expect(countedLength('')).toBe(FOOTER_RESERVE)
  expect(countedLength('abc')).toBe(3 + FOOTER_RESERVE)
  // Around the text nothing counts; a Windows line break is one character, as the server stores it.
  expect(countedLength('  abc  ')).toBe(3 + FOOTER_RESERVE)
  expect(countedLength('a\r\nb')).toBe(3 + FOOTER_RESERVE)
  expect(countedLength('a\rb')).toBe(3 + FOOTER_RESERVE)
  expect(normaliseText('\r\n a\r\nb \r\n')).toBe('a\nb')
  // An emoji is two UTF-16 units; a letter of Cyrillic is one.
  expect(countedLength('😀')).toBe(2 + FOOTER_RESERVE)
  expect(countedLength('Привет')).toBe(6 + FOOTER_RESERVE)
})

test('the limits are 4096 without a photo and 1024 with one, and the excess is counted over them', () => {
  expect([limitFor(false), limitFor(true)]).toEqual([4096, 1024])
  const exact = (limit: number) => 'a'.repeat(limit - FOOTER_RESERVE)
  expect([overBy(exact(4096), false), overBy(exact(4096) + 'a', false), overBy(exact(4096) + 'abc', false)]).toEqual([0, 1, 3])
  expect([overBy(exact(1024), true), overBy(exact(1024) + '😀', true)]).toEqual([0, 2])
  // A text that fits without a photo and not with one.
  expect([overBy('a'.repeat(2000), false), overBy('a'.repeat(2000), true)]).toEqual([0, 2000 + FOOTER_RESERVE - 1024])
})

test('the night is 21:00 up to 10:00 in Almaty, whatever the browser’s zone', () => {
  // Almaty is UTC+5.
  const at = (utc: string) => new Date(`2026-12-20T${utc}:00Z`)
  expect(isNight(at('15:59'))).toBe(false) // 20:59
  expect(isNight(at('16:00'))).toBe(true) // 21:00
  expect(isNight(at('18:40'))).toBe(true) // 23:40
  expect(isNight(at('19:00'))).toBe(true) // 00:00
  expect(isNight(at('04:59'))).toBe(true) // 09:59
  expect(isNight(at('05:00'))).toBe(false) // 10:00
  expect(isNight(at('12:00'))).toBe(false)
  expect(almatyClock(at('18:40')).label).toBe('23:40')
})

test('the confirmation names the number in correct Russian forms', async () => {
  const i18n = i18next.createInstance()
  await i18n.init({ lng: 'ru', resources: { ru: { translation: strings('ru') } } })
  const title = (count: number) => i18n.t('admin.announcements.confirmTitle', { count })
  expect([1, 2, 4, 5, 11, 12, 21, 22, 124].map(title)).toEqual([
    'Отправить 1 гостю?',
    'Отправить 2 гостям?',
    'Отправить 4 гостям?',
    'Отправить 5 гостям?',
    'Отправить 11 гостям?',
    'Отправить 12 гостям?',
    'Отправить 21 гостю?',
    'Отправить 22 гостям?',
    'Отправить 124 гостям?',
  ])
  expect([1, 124].map((count) => i18n.t('admin.announcements.confirmButton', { count }))).toEqual(['Отправить 1 гостю', 'Отправить 124 гостям'])
  expect([1, 2, 5, 21, 124].map((count) => i18n.t('admin.announcements.audience', { count }))).toEqual([
    'Получит 1 гость.',
    'Получат 2 гостя.',
    'Получат 5 гостей.',
    'Получит 21 гость.',
    'Получат 124 гостя.',
  ])
  expect([1, 3, 12].map((count) => i18n.t('admin.announcements.over', { count }))).toEqual(['Длиннее на 1 знак', 'Длиннее на 3 знака', 'Длиннее на 12 знаков'])
})

test('every refusal of the API has its own sentence in all three languages', () => {
  for (const lang of ['ru', 'kz', 'en']) {
    const errors = strings(lang).admin.announcements.errors as Record<string, string>
    const missing = ERROR_CODES.filter((code) => !(code in errors) && !(`${code}_other` in errors))
    expect(missing, lang).toEqual([])
    expect('unknown' in errors, lang).toBe(true)
  }
  const ru = strings('ru').admin.announcements.errors as Record<string, string>
  expect(ru.start_guest_bot).toBe('Откройте бота для гостей и нажмите «Старт», потом повторите')
  // A sentence of one code is not another’s.
  const sentences = ERROR_CODES.map((code) => ru[code] ?? ru[`${code}_one`])
  expect(new Set(sentences).size).toBe(ERROR_CODES.length)
})

function failure(status: number, data: unknown) {
  return new AxiosError('failed', String(status), undefined, undefined, { status, data, statusText: '', headers: {}, config: {} as never })
}

test('a failed request is read into a code the page has a sentence for', () => {
  expect(problemOf(failure(422, { detail: { code: 'too_long', over: 12, limit: 1024, with_photo: false } }))).toMatchObject({ code: 'too_long', over: 12 })
  expect(problemOf(failure(422, { detail: { code: 'too_long', over: 5, limit: 1024, with_photo: true } }))).toMatchObject({ code: 'too_long_photo', over: 5 })
  expect(problemOf(failure(409, { detail: { code: 'audience_changed', audience: 130 } }))).toMatchObject({ code: 'audience_changed', audience: 130 })
  expect(problemOf(failure(409, { detail: { code: 'start_guest_bot' } })).code).toBe('start_guest_bot')
  expect(problemOf(failure(415, { detail: 'Only JPEG, PNG or WebP photos' })).code).toBe('photo_type')
  expect(problemOf(failure(413, { detail: 'Photo too large (max 20 MB)' })).code).toBe('photo_too_big')
  // Not a code of ours, a text, no answer at all: the general sentence.
  expect(problemOf(failure(500, { detail: { code: 'something_new' } })).code).toBe('unknown')
  expect(problemOf(failure(404, { detail: 'Not found' })).code).toBe('unknown')
  expect(problemOf(new Error('Network Error')).code).toBe('unknown')
})

test('the form is saved only when it says something other than the saved draft', () => {
  const draft = {
    text: 'Зима\nСкидки', button_kind: 'host' as const, button_label: 'Смотреть', host_company_id: 'h1', promo_code_id: 'p1',
  } as never
  const form = formOf(draft, 'Смотреть квартиры')
  const saved = toBody(form)
  expect(sameBody(toBody({ ...form, text: '  Зима\r\nСкидки \n' }), saved)).toBe(true)
  expect(sameBody(toBody({ ...form, text: 'Зима\nСкидки!' }), saved)).toBe(false)
  expect(sameBody(toBody({ ...form, promo: '' }), saved)).toBe(false)
  // A catalogue button has no host, and a text without a button no label or code: the server drops them too.
  expect(toBody({ ...form, kind: 'catalog' })).toMatchObject({ host_company_id: null, promo_code_id: 'p1', button_label: 'Смотреть' })
  expect(toBody({ ...form, kind: 'catalog', promo: '' })).toMatchObject({ host_company_id: null, promo_code_id: null })
  expect(toBody({ ...form, kind: 'none' })).toMatchObject({ promo_code_id: null })
  expect(toBody({ ...form, kind: 'none' })).toMatchObject({ button_label: null, host_company_id: null })
  expect(formOf(null, 'Смотреть квартиры')).toEqual({ text: '', kind: 'none', label: 'Смотреть квартиры', host: '', promo: '' })
})

test('a catalogue button carries a Day code, and another kind of button never keeps the old code', () => {
  const draft = {
    text: 'Зима', button_kind: 'catalog' as const, button_label: 'Смотреть', host_company_id: null, promo_code_id: 'day-1',
  } as never
  const form = formOf(draft, 'Смотреть квартиры')
  expect(form).toMatchObject({ kind: 'catalog', host: '', promo: 'day-1' })
  expect(toBody(form)).toEqual({ text: 'Зима', button_kind: 'catalog', button_label: 'Смотреть', host_company_id: null, promo_code_id: 'day-1' })
  expect(withKind(form, 'host')).toMatchObject({ kind: 'host', promo: '' })
  expect(withKind(form, 'none').promo).toBe('')
  // The same kind pressed again keeps the code.
  expect(withKind(form, 'catalog')).toBe(form)
})
