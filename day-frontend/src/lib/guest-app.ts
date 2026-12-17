/** The guests' Telegram Mini App as one app: the mark that says a page runs inside it, and the
 *  address the bot's buttons ask `/me` to open (`/me?go=<path>`). */

import { DAY_PAGES } from './guest-links'

const APP_KEY = 'guest_app'
const LANGUAGE_KEY = 'guest_account_language'

// Where a value waits when the browser keeps no storage: it lasts as long as the page, which in an app
// that never reloads is the whole visit.
const memory = new Map<string, string>()

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key) ?? memory.get(key) ?? null
  } catch {
    return memory.get(key) ?? null
  }
}

function write(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value)
  } catch {
    // Storage closed: the memory above holds it.
  }
  memory.set(key, value)
}

/** `/me` calls this once it runs inside Telegram: from then on, in this tab, the guest pages are parts of the app.
 *  sessionStorage, not localStorage: a guest's browser tab is never the app. */
export function markGuestApp() {
  write(APP_KEY, '1')
  // The bar pads by env(safe-area-inset-bottom), which is 0 on an iPhone unless the page covers the screen's edges
  // (as the staff Mini App does). For the whole visit: the bar stands on pages other than this one.
  const meta = document.querySelector('meta[name="viewport"]')
  const content = meta?.getAttribute('content')
  if (meta && content && !content.includes('viewport-fit')) meta.setAttribute('content', `${content}, viewport-fit=cover`)
}

/** Whether this tab is the guests' app. The one reader of the mark: outside the app every page is as it was. */
export function inGuestApp(): boolean {
  return read(APP_KEY) === '1'
}

/** The language of the guest's account, kept for the pages that open before the app asks again. */
export function rememberAccountLanguage(language: string) {
  write(LANGUAGE_KEY, language)
}

export function accountLanguage(): string | null {
  return read(LANGUAGE_KEY)
}

// ASCII control characters and DEL: a line break or a tab in an address is how a check and a browser read it differently.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/
const SLUG = /^[A-Za-z0-9-]+$/
const CODE = /^[A-Za-z0-9]+$/

/** Where `/me?go=<raw>` may lead: the safe path (with its query, so a promo code goes along), or null.
 *  `raw` is the value as `URLSearchParams` gives it, decoded once. The list: the catalogue, a city or a company,
 *  a flat, a guest's booking page and the cabinet's own pages; any other page of Day (the host's cabinet, the
 *  sign-in) is refused. */
export function goPath(raw: string | null, origin: string): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || CONTROL.test(raw)) return null
  let url: URL
  try {
    url = new URL(raw, origin)
  } catch {
    return null
  }
  if (url.origin !== origin || url.pathname.includes('//')) return null
  const words = url.pathname.split('/').filter(Boolean)
  const [first, second] = words
  const allowed =
    words.length === 0 ||
    (first === 'catalog' && words.length === 1) ||
    (first === 'g' && words.length === 2 && CODE.test(second)) ||
    (first === 'me' && words.length <= 2 && (second === undefined || SLUG.test(second))) ||
    (!DAY_PAGES.includes(first) && words.length <= 2 && SLUG.test(first) && (second === undefined || CODE.test(second)))
  if (!allowed) return null
  // A link into the cabinet does not carry its own `go` on: the move happens once.
  if (first === 'me') url.searchParams.delete('go')
  return `${url.pathname}${url.search}`
}
