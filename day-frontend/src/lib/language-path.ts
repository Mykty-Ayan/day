/** /en/almaty and /kk/almaty: Day's guest pages in English and in Kazakh have addresses of their own, for a
 *  search to show each guest theirs (nginx.conf, link_preview.py). The app has one address a page and keeps the
 *  guest's language apart: it takes the language from such an address and goes on at the page's own.
 *  Imported first in main.tsx, for its effect: the router reads the address as it is made. */

import type { GuestLanguage } from './public-stay'

export function languageOfPath(pathname: string): { language: GuestLanguage; path: string } | null {
  const found = /^\/(en|kk)(\/.*)?$/.exec(pathname)
  if (!found) return null
  // One slash at the start: «//site» would be another site's address.
  return { language: found[1] === 'kk' ? 'kz' : 'en', path: `/${(found[2] ?? '').replace(/^\/+/, '')}` }
}

const asked = typeof window === 'undefined' ? null : languageOfPath(window.location.pathname)
if (asked) {
  try {
    localStorage.setItem('guest-language', asked.language)
  } catch {
    // Private mode: the page opens in the browser's language.
  }
  window.history.replaceState(window.history.state, '', `${asked.path}${window.location.search}${window.location.hash}`)
}
