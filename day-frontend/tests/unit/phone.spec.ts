import { expect, test } from '@playwright/test'
import { formatPhone, fullPhone, phoneE164, phoneLibReady, typingPhone } from '../../src/lib/phone'

test.beforeAll(() => phoneLibReady)

/** What the field shows after each key of `keys`, typed one by one. */
const typed = (keys: string) => [...keys].reduce((value, key) => typingPhone(value + key), '')

test('a Kazakh number reads one way however it was written', () => {
  for (const raw of ['87472455215', '+77472455215', '77472455215', '7472455215', '+7 (747) 245-52-15', '8 747 245 52 15']) {
    expect(formatPhone(raw), raw).toBe('+7 747 245 52 15')
  }
})

test('a foreign number reads in its own country way', () => {
  expect(formatPhone('+998901234567')).toBe('+998 90 123 45 67')
  expect(formatPhone('998901234567')).toBe('+998 90 123 45 67')
  expect(formatPhone('+996555123456')).toBe('+996 555 123 456')
  expect(formatPhone('+905321234567')).toBe('+90 532 123 45 67')
  expect(formatPhone('+79161234567')).toBe('+7 916 123 45 67')
})

test('text that is no whole number stays as it was', () => {
  expect(formatPhone('12')).toBe('12')
  expect(formatPhone('+7 702 377 45 6')).toBe('+7 702 377 45 6')
  expect(formatPhone('')).toBe('')
})

test('typing puts the spaces in as the digits come', () => {
  expect(typed('87472455215')).toBe('+7 747 245 52 15')
  expect(typed('+77472455215')).toBe('+7 747 245 52 15')
  expect(typed('+99890123')).toBe('+998 90 123')
  expect(typed('998901234567')).toBe('+998 90 123 45 67')
  expect(typed('8747')).toBe('+7 747')
})

test('digits from 7 without a plus wait for the eleventh before taking +7', () => {
  expect(typed('7472455215')).toBe('747 245 52 15')
  expect(formatPhone(typed('7472455215'))).toBe('+7 747 245 52 15')
  expect(typed('77472455215')).toBe('+7 747 245 52 15')
})

test('an emptied field stays empty, a lone plus stays', () => {
  expect(typingPhone('')).toBe('')
  expect(typingPhone('+')).toBe('+')
  expect(typingPhone('+7 ')).toBe('+7')
})

test('a number is sent in one form, E.164, however it was typed', () => {
  for (const raw of ['87472455215', '+7 747 245 52 15', '747 245 52 15', '77472455215']) expect(phoneE164(raw), raw).toBe('+77472455215')
  expect(phoneE164('+998 90 123 45 67')).toBe('+998901234567')
  expect(phoneE164(' 12 ')).toBe('12')
  expect(phoneE164('')).toBe('')
})

test('a full number: exactly eleven digits for +7, 10 to 15 for the rest', () => {
  for (const whole of ['+7 701 555 01 42', '8 701 555 01 42', '701 555 01 42', '+998 90 123 45 67', '+90 532 123 45 67']) expect(fullPhone(whole), whole).toBe(true)
  // One digit over or short is somebody else's number, or nobody's: the invoice would go there.
  for (const wrong of ['+7 701 555 01 423', '701 55', '+7 701 555 01 4', '']) expect(fullPhone(wrong), wrong).toBe(false)
})
