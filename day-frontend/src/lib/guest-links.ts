/** A company's site for guests: /<its address>. */
export const sitePath = (slug: string) => `/${slug}`

/** A flat's page for guests: /<its company's address>/<the flat's code>. */
export const flatPath = (slug: string, code: string) => `/${slug}/${code}`

// The first word of every path Day's own pages take (src/routes). A company's site lives beside
// them at /<its address>, so none of these is a company. The server refuses them as an address
// (RESERVED_SLUGS) and nginx keeps them off the guest shell: tests/unit/guest-links.spec.ts
// holds the three lists together.
export const DAY_PAGES = [
  'agents',
  'ai-import',
  'analytics',
  'blacklist',
  'bookings',
  'catalog',
  'cleaner',
  'cleaning',
  'expenses',
  'forgot-password',
  'g',
  'inventory',
  'login',
  'o',
  'properties',
  'readiness',
  'register',
  'settings',
  'site',
  'tma',
]

/** A company's site or one of its flats: /<address> or /<address>/<code>, not a page of Day's own. */
export function isCompanyPath(pathname: string): boolean {
  const words = pathname.split('/').filter(Boolean)
  return (words.length === 1 || words.length === 2) && !DAY_PAGES.includes(words[0])
}
