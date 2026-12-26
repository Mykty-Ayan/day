import type { ChangeEvent } from 'react'

/** Foreign numbers are spaced by libphonenumber-js, ~44 KB gzip: it comes
 *  after the page, not inside every page's bundle. Until it is in (a moment
 *  after start), or if it never comes, a foreign number shows as typed; +7
 *  needs none of it. */
let lib: typeof import('libphonenumber-js/min') | undefined
export const phoneLibReady = import('libphonenumber-js/min').then(
  (loaded) => {
    lib = loaded
  },
  () => undefined,
)

/** Digits to dial or open in WhatsApp. Kazakh numbers come as "8 701…", "701…"
 *  or "+7 701…"; wa.me and tel: need "7701…". A number written with its own "+"
 *  already carries its country code (+852 9123 4567 is not "8 …"). */
export function phoneDigits(raw: string | null | undefined): string {
  const text = (raw ?? '').trim()
  const digits = text.replace(/\D/g, '')
  if (text.startsWith('+')) return digits
  if (digits.length === 11 && digits.startsWith('8')) return `7${digits.slice(1)}`
  if (digits.length === 10 && digits.startsWith('7')) return `7${digits}`
  return digits
}

/** "702 377 45 67" — Day's way for a +7 number, by threes, then twos. */
function groupNational(national: string): string {
  const groups = [national.slice(0, 3), national.slice(3, 6), national.slice(6, 8), national.slice(8, 10)]
  return groups.filter(Boolean).join(' ') + national.slice(10)
}

const groupSeven = (national: string) => `+7 ${groupNational(national)}`.trimEnd()

/** A whole number as people read it: "+7 702 377 45 67" for Kazakhstan and
 *  Russia, "+998 90 123 45 67", "+90 532 123 45 67" for the rest. Text that is
 *  no number we know stays as it was typed. */
export function formatPhone(raw: string): string {
  const digits = phoneDigits(raw)
  if (/^7\d{10}$/.test(digits)) return groupSeven(digits.slice(1))
  const parsed = lib && digits.length >= 8 ? lib.parsePhoneNumberFromString(`+${digits}`) : undefined
  return parsed?.isPossible() ? parsed.formatInternational() : raw
}

/** The number as it is being typed, spaced. A leading 8 is Kazakhstan's own
 *  way to write +7. Digits from 7 without a "+" may be "702…" without the code
 *  or "7702…" with it: they stay without a "+" until the eleventh digit, and
 *  formatPhone settles ten of them once typing stops. Any other digits carry
 *  their country code ("998…" is +998). */
export function typingPhone(raw: string): string {
  const text = raw.trimStart()
  const plus = text.startsWith('+')
  let digits = text.replace(/\D/g, '')
  if (!digits) return plus ? '+' : ''
  if (!plus && digits.startsWith('8')) digits = `7${digits.slice(1)}`
  else if (!plus && digits.startsWith('7') && digits.length <= 10) return groupNational(digits)
  if (digits.startsWith('7')) return groupSeven(digits.slice(1))
  return lib ? new lib.AsYouType().input(`+${digits}`) : `+${digits}`
}

/** onChange of a phone field: the text typed, spaced, with the caret kept
 *  after the same digit it was after (a space put in front does not push it). */
export function typedPhone(event: ChangeEvent<HTMLInputElement>): string {
  const input = event.target
  const typed = input.value
  const caret = input.selectionStart ?? typed.length
  const before = typed.slice(0, caret).replace(/\D/g, '').length
  const next = typingPhone(typed)
  if (caret < typed.length) {
    requestAnimationFrame(() => {
      let at = 0
      for (let seen = 0; at < next.length && seen < before; at++) if (/\d/.test(next[at])) seen++
      input.setSelectionRange(at, at)
    })
  }
  return next
}

/** What to look a typed number up by: its digits, and for +7 only those after
 *  the 7, so "+7 747" still finds a guest saved as "8 747…" or "7747…". */
export function phoneSearch(value: string): string {
  const text = value.trim()
  const digits = text.replace(/\D/g, '')
  return text.startsWith('+7') ? digits.slice(1) : digits
}

/** The form a number is sent and stored in, E.164: "+77472455215",
 *  "+998901234567". Text that is no number goes as typed. The server keeps
 *  the same rule (phone_e164) for whoever else sends a number. */
export function phoneE164(raw: string): string {
  const digits = phoneDigits(raw)
  return digits.length >= 10 && digits.length <= 15 ? `+${digits}` : raw.trim()
}

/** A number a call or an invoice can reach: +7 has exactly eleven digits, any other country's 10 to 15 with its code. */
export function fullPhone(raw: string): boolean {
  const digits = phoneDigits(raw)
  return digits.startsWith('7') ? digits.length === 11 : digits.length >= 10 && digits.length <= 15
}
