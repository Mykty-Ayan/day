/**
 * A photo at the width a guest page shows it, so a card does not load a phone's 5 MB original.
 *
 * Day's own storage keeps smaller WebP copies beside each listing photo, named after it:
 * `<original>.w720.webp` and `.w1200.webp`; a minibar product has the 720 one only
 * (day-backend/app/infrastructure/storage/photo_copies.py). Airbnb's CDN resizes on request.
 * Any other address has no smaller version and is used as it is.
 */

export const PHOTO_WIDTHS = [720, 1200] as const
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number]

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
// The key the API gives a stored photo: <prefix>/<flat or company id>/<random id>.<type>.
const OWN_PHOTO = new RegExp(`/(properties|products)/${UUID}/${UUID}\\.(jpg|png|webp)$`, 'i')

/** The photo's address at that width, or the address unchanged when there is no such copy. */
export function sizedPhoto(url: string, width: PhotoWidth): string {
  const own = OWN_PHOTO.exec(url)
  if (own) return own[1].toLowerCase() === 'products' && width !== 720 ? url : `${url}.w${width}.webp`
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  if (parsed.hostname === 'muscache.com' || parsed.hostname.endsWith('.muscache.com')) {
    parsed.search = `im_w=${width}`
    parsed.hash = ''
    return parsed.toString()
  }
  return url
}

/** A srcset of the widths the photo has, or undefined when it has none but its own. */
export function photoSrcSet(url: string): string | undefined {
  const sized = PHOTO_WIDTHS.map((w) => [sizedPhoto(url, w), w] as const).filter(([u]) => u !== url)
  return sized.length ? sized.map(([u, w]) => `${u} ${w}w`).join(', ') : undefined
}
