/**
 * The strings a guest's page needs, a slice of the cabinet's three locale files. A guest opens
 * Day from a link and never needs the cabinet's 478 KB of text, so the main bundle carries
 * only these (`virtual:guest-strings`, built in vite.config.ts) and the cabinet loads the
 * rest before its first screen (`loadCabinetStrings` in i18n.ts).
 *
 * A path is a whole section ('guest') or one branch of a section ('properties.checkInMethod').
 * A key the guest pages ask for and this list leaves out shows the guest a raw key, as the
 * fallback language has it too: tests/unit/guest-strings.spec.ts walks the guest pages' code
 * and fails on it. `crash` is the router's screen for a page that threw, the one string the
 * cabinet needs while its own are not here (a chunk that failed to load).
 */

export type Tree = { [key: string]: string | Tree }

export const GUEST_STRING_PATHS: string[] = [
  'guest', 'guestBook', 'guestCatalog', 'guestCompany', 'guestMe', 'guestOffer', 'guestPanel', 'guestStay',
  'hostLanding', 'stayHere', 'crash', 'properties.checkInMethod',
]

/** The `paths` of a locale tree, with their place in it kept. */
export function pickStrings(tree: Tree, paths: string[] = GUEST_STRING_PATHS): Tree {
  const picked: Tree = {}
  for (const path of paths) {
    const words = path.split('.')
    let from: string | Tree | undefined = tree
    let into = picked
    for (const [index, word] of words.entries()) {
      if (typeof from !== 'object' || !(word in from)) {
        from = undefined
        break
      }
      from = from[word]
      if (index === words.length - 1) {
        into[word] = from
      } else {
        const next = into[word]
        into = typeof next === 'object' ? next : (into[word] = {})
      }
    }
  }
  return picked
}
