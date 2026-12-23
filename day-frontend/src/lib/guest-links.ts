/** A company's site for guests: /<its address>. */
export const sitePath = (slug: string) => `/${slug}`

/** A flat's page for guests: /<its company's address>/<the flat's code>. */
export const flatPath = (slug: string, code: string) => `/${slug}/${code}`

// The first word of every path Day's own pages take (src/routes). A company's site lives beside
// them at /<its address>, so none of these is a company. The server refuses them as an address
// (RESERVED_SLUGS) and nginx keeps them off the guest shell: tests/unit/guest-links.spec.ts
// holds the three lists together.
export const DAY_PAGES = [
  'admin',
  'agents',
  'ai-import',
  'analytics',
  'blacklist',
  'bookings',
  'catalog',
  'cleaner',
  'cleaning',
  'en',
  'expenses',
  'forgot-password',
  'g',
  'guide',
  'host',
  'inventory',
  'kk',
  'login',
  'me',
  'o',
  'promo-codes',
  'properties',
  'readiness',
  'register',
  'settings',
  'site',
  'tma',
]

// Day's two sides live on two addresses (the owner's choice, 10 Dec 2026): guests on one
// (day.…), the cabinet and the Mini App on the other (app.…); nginx.conf sends each page to its
// side. Unset, as on a local stand, both sides are the one address the app runs on.
const originOf = (url: string | undefined) => (url ?? '').replace(/\/+$/, '')
export const GUEST_ORIGIN = originOf(import.meta.env?.VITE_GUEST_URL)
export const CABINET_ORIGIN = originOf(import.meta.env?.VITE_CABINET_URL)

/** A guest page's full link, as the cabinet copies it: on the guests' address, wherever the cabinet runs. */
export function guestLink(path: string, here = window.location.origin, guests = GUEST_ORIGIN): string {
  return `${guests || here}${path}`
}

/** Which of Day's two addresses this is; null when they are not split (both are needed, as in nginx). */
export function daySide(here = window.location.origin, guests = GUEST_ORIGIN, cabinet = CABINET_ORIGIN) {
  if (!guests || !cabinet) return null
  if (here === guests) return 'guest'
  if (here === cabinet) return 'cabinet'
  return null
}

/** A company's site or one of its flats: /<address> or /<address>/<code>, not a page of Day's own. */
export function isCompanyPath(pathname: string): boolean {
  const words = pathname.split('/').filter(Boolean)
  return (words.length === 1 || words.length === 2) && !DAY_PAGES.includes(words[0])
}

// Guest pages, opened by a link, nobody signs in: a personal link, the guest's own booking, Day's articles.
// A company's site and its flats' pages are guest pages too, at /<the company's address>.
const GUEST_PAGE_PREFIXES = ['/o/', '/g/', '/me/', '/guide/']
// Day's common catalogue of flats: a guest page with no code of its own. It is Day's first page
// too: at `/` the index route sends a signed-in user on to the cabinet before anything shows.
// Day's page for hosts (/host) is open to anyone in the same way. The guest's own cabinet
// (/me, /me/…) signs in from Telegram itself.
const CATALOG_ROUTES = ['/catalog', '/', '/host', '/me']

/** A page a guest sees: all the rest is the cabinet (and the Mini App), with its own strings. */
export const isGuestPage = (pathname: string) =>
  CATALOG_ROUTES.includes(pathname) ||
  GUEST_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
  isCompanyPath(pathname)
