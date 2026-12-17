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

/** Remember the guest's language the way the frame's own picker does, and turn the page to it:
 *  for a picker of the page's own (the profile's). */
export function pickGuestLanguage(next: GuestLanguage) {
  try {
    localStorage.setItem('guest-language', next)
  } catch {
    // Private mode: the pick lasts for this visit.
  }
  window.dispatchEvent(new CustomEvent<GuestLanguage>(LANGUAGE_PICKED, { detail: next }))
}
