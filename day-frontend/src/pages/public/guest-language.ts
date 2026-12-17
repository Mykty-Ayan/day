import { updateMe, type GuestMe } from '../../api/guest-app'
import { inGuestApp } from '../../lib/guest-app'
import { type GuestLanguage } from '../../lib/public-stay'

export const LANGUAGES: { code: GuestLanguage; name: string; locale: string }[] = [
  { code: 'ru', name: 'Русский', locale: 'ru-RU' },
  { code: 'kz', name: 'Қазақша', locale: 'kk-KZ' },
  { code: 'en', name: 'English', locale: 'en-GB' },
  { code: 'zh', name: '中文', locale: 'zh-CN' },
  { code: 'tr', name: 'Türkçe', locale: 'tr-TR' },
  { code: 'de', name: 'Deutsch', locale: 'de-DE' },
  { code: 'ko', name: '한국어', locale: 'ko-KR' },
  { code: 'uz', name: 'Oʻzbekcha', locale: 'uz-Latn-UZ' },
  // Latin digits: a price and a date read as on the guest's Kaspi invoice.
  { code: 'ar', name: 'العربية', locale: 'ar-u-nu-latn' },
]

export const LANGUAGE_PICKED = 'guest-language-picked'

/** The three the account can hold: the bot writes the guest in one of them. */
const ACCOUNT_LANGUAGES: GuestLanguage[] = ['ru', 'kz', 'en']

/** Turn the page to `language` without remembering it. */
export function turnGuestPage(language: GuestLanguage) {
  window.dispatchEvent(new CustomEvent<GuestLanguage>(LANGUAGE_PICKED, { detail: language }))
}

/** Whether the guest has picked a language here before. */
export function hasPickedLanguage(): boolean {
  try {
    return localStorage.getItem('guest-language') !== null
  } catch {
    return false
  }
}

/** Remember the guest's language the way the frame's own picker does, and turn the page to it: the one place a pick
 *  is kept, for the frame's globe and the profile's list. In the guests' app a pick of ru, kz or en goes to the
 *  account too, which is what the bot writes in: that save is returned (null when there is none) for a caller
 *  that shows how it went. `save` false: only the page turns (putting a pick back after a failed save). */
export function pickGuestLanguage(next: GuestLanguage, save = true): Promise<GuestMe> | null {
  try {
    localStorage.setItem('guest-language', next)
  } catch {
    // Private mode: the pick lasts for this visit.
  }
  turnGuestPage(next)
  return save && inGuestApp() && ACCOUNT_LANGUAGES.includes(next) ? updateMe({ language: next }) : null
}
