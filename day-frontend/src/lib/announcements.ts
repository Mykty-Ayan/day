import { isAxiosError } from 'axios'
import type { Announcement, AnnouncementBody, ButtonKind } from '../api/announcements'

// Telegram's limits as the server counts them (the same numbers, so the counter never disagrees with a refusal).
export const LIMIT_WITH_PHOTO = 1024
export const LIMIT_WITHOUT_PHOTO = 4096
export const BUTTON_LABEL_MAX = 40

// The server keeps the longest footer free whatever the guest's language is (the Kazakh one, 28 characters,
// after a blank line). The page reads `length` and `limit` of the server's last answer too.
const LONGEST_FOOTER = 'Жаңалықтарды жібермеу: /stop'
export const FOOTER_RESERVE = 2 + LONGEST_FOOTER.length

/** As the server stores a text: line breaks of one kind, nothing around it. */
export const normaliseText = (text: string) => text.replace(/\r\n?/g, '\n').trim()

/** What the text takes of the limit, the footer included. A JS string counts in UTF-16 units, as Telegram does. */
export const countedLength = (text: string) => normaliseText(text).length + FOOTER_RESERVE

export const limitFor = (hasPhoto: boolean) => (hasPhoto ? LIMIT_WITH_PHOTO : LIMIT_WITHOUT_PHOTO)

/** How many characters the text is over the limit; 0 when it fits. */
export const overBy = (text: string, hasPhoto: boolean) => Math.max(0, countedLength(text) - limitFor(hasPhoto))

export const firstLine = (text: string) => normaliseText(text).split('\n')[0]

/** The text without its first line, which is the title. */
export const restOfText = (text: string) => normaliseText(text).split('\n').slice(1).join('\n').replace(/^\n+/, '')

// All of Kazakhstan is UTC+5 since 1 March 2024. Counted by hand, not by the zone's name: a phone with an older
// list of zones (Safari keeps the system's) still reads Almaty as UTC+6 and would be an hour off.
const ALMATY_OFFSET_MS = 5 * 3_600_000
const NIGHT_FROM = 21
const NIGHT_TO = 10

/** The time on the clock of Almaty, where the guests live: 21:00 up to 10:00 is the night. */
export function almatyClock(now: Date): { hour: number; label: string } {
  const there = new Date(now.getTime() + ALMATY_OFFSET_MS)
  return { hour: there.getUTCHours(), label: there.toISOString().slice(11, 16) }
}

export const isNight = (now: Date) => {
  const { hour } = almatyClock(now)
  return hour >= NIGHT_FROM || hour < NIGHT_TO
}

/** The server's date is UTC without a zone: it is read as UTC and shown in the browser's time. */
export const utcDate = (iso: string) => new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`)

export type Form = { text: string; kind: ButtonKind; label: string; host: string; promo: string }

/** The body as the server will keep it: the form without what the kind of button makes meaningless. */
export function toBody(form: Form): AnnouncementBody {
  return {
    text: normaliseText(form.text),
    button_kind: form.kind,
    button_label: form.kind === 'none' ? null : form.label.trim(),
    host_company_id: form.kind === 'host' && form.host ? form.host : null,
    // A host's code on the host button, a Day code on the catalogue button: the server tells them apart by the id.
    promo_code_id: form.kind !== 'none' && form.promo ? form.promo : null,
  }
}

/** Another kind of button never keeps the code of the old one. */
export const withKind = (form: Form, kind: ButtonKind): Form => (kind === form.kind ? form : { ...form, kind, promo: '' })

export const formOf = (a: Announcement | null, defaultLabel: string): Form => ({
  text: a?.text ?? '',
  kind: a?.button_kind ?? 'none',
  label: a?.button_label ?? defaultLabel,
  host: a?.host_company_id ?? '',
  promo: a?.promo_code_id ?? '',
})

export const sameBody = (a: AnnouncementBody, b: AnnouncementBody) => JSON.stringify(a) === JSON.stringify(b)

/** Every refusal of the announcements API has a sentence of its own in `admin.announcements.errors`. */
export const ERROR_CODES = [
  'too_long', 'too_long_photo', 'text_required', 'button_label_required', 'button_host_required', 'host_not_in_catalog',
  'promo_not_valid', 'photo_unreadable', 'photo_proportions', 'photo_too_big', 'photo_type', 'not_draft', 'not_tested',
  'audience_changed', 'no_audience', 'link_telegram', 'start_guest_bot', 'edited', 'telegram_failed', 'bot_off',
  'two_factor_required',
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]
export type Problem = { code: ErrorCode | 'unknown'; over?: number; limit?: number; audience?: number }

/** The code of a failed request, read from its answer; 415 and 413 carry a plain text, not a code. */
export function problemOf(error: unknown): Problem {
  if (!isAxiosError(error) || !error.response) return { code: 'unknown' }
  const { status, data } = error.response
  if (status === 415) return { code: 'photo_type' }
  if (status === 413) return { code: 'photo_too_big' }
  const detail = (data as { detail?: unknown } | undefined)?.detail
  if (typeof detail !== 'object' || detail === null) return { code: 'unknown' }
  const d = detail as { code?: string; over?: number; limit?: number; audience?: number; with_photo?: boolean }
  let code = d.code
  if (code === 'too_long' && d.with_photo) code = 'too_long_photo'
  if (!(ERROR_CODES as readonly string[]).includes(code ?? '')) return { code: 'unknown' }
  return { code: code as ErrorCode, over: d.over, limit: d.limit, audience: d.audience }
}
