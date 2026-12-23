import { catalogSearch } from './public-stay'

/** A city of Kazakhstan: its page in Day's catalogue (/<slug>), its name as a flat's address
 *  bears it, and, for the Russian heading, the name after «в». */
export type City = { slug: string; name: string; inRu: string }

// The cities a flat's address offers, so that everyone writes one spelling, and the catalogue's
// own page of each at /<slug>, beside the companies' sites (the owner's choice, 10 Dec 2026).
// The server keeps these words from any company (RESERVED_SLUGS); tests/unit/guest-links.spec.ts
// holds the lists together. A city typed another way has no page: the catalogue finds it by name.
export const CITIES: City[] = [
  { slug: 'almaty', name: 'Алматы', inRu: 'в\u00a0Алматы' },
  { slug: 'astana', name: 'Астана', inRu: 'в\u00a0Астане' },
  { slug: 'shymkent', name: 'Шымкент', inRu: 'в\u00a0Шымкенте' },
  { slug: 'karaganda', name: 'Караганда', inRu: 'в\u00a0Караганде' },
  { slug: 'aktobe', name: 'Актобе', inRu: 'в\u00a0Актобе' },
  { slug: 'atyrau', name: 'Атырау', inRu: 'в\u00a0Атырау' },
  { slug: 'aktau', name: 'Актау', inRu: 'в\u00a0Актау' },
  { slug: 'pavlodar', name: 'Павлодар', inRu: 'в\u00a0Павлодаре' },
  { slug: 'taraz', name: 'Тараз', inRu: 'в\u00a0Таразе' },
  { slug: 'oskemen', name: 'Усть-Каменогорск', inRu: 'в\u00a0Усть-Каменогорске' },
  { slug: 'semey', name: 'Семей', inRu: 'в\u00a0Семее' },
  { slug: 'kostanay', name: 'Костанай', inRu: 'в\u00a0Костанае' },
  { slug: 'oral', name: 'Уральск', inRu: 'в\u00a0Уральске' },
  { slug: 'kyzylorda', name: 'Кызылорда', inRu: 'в\u00a0Кызылорде' },
  { slug: 'petropavl', name: 'Петропавловск', inRu: 'в\u00a0Петропавловске' },
  { slug: 'turkistan', name: 'Туркестан', inRu: 'в\u00a0Туркестане' },
  { slug: 'kokshetau', name: 'Кокшетау', inRu: 'в\u00a0Кокшетау' },
]

export const cityBySlug = (slug: string) => CITIES.find((city) => city.slug === slug) ?? null

/** The city of this name, as the catalogue spells cities (case and spaces aside). */
export const cityByName = (name: string) => {
  const asked = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru')
  return CITIES.find((city) => city.name.toLocaleLowerCase('ru') === asked) ?? null
}

/** A residential complex with a page of its own in the catalogue, /<city>/<slug>. */
export type Complex = { city: string; slug: string; name: string }

// The server's list (day-backend/app/content/complexes.json) holds what Day tells of each; here is
// only what the route and the heading need before it answers. tests/unit/guest-links.spec.ts holds
// the two together. Always «zhk-…»: a flat's code in the same place of an address has no hyphen.
export const COMPLEXES: Complex[] = [{ city: 'almaty', slug: 'zhk-auezov-city', name: 'Auezov City' }]

export const complexBySlug = (city: string, slug: string) =>
  COMPLEXES.find((complex) => complex.city === city && complex.slug === slug) ?? null

type StayAsked = { checkIn: string; checkOut: string; guests: number } | null

/** Where the catalogue shows a city (null: all of them) for these dates: a city of the list on its
 *  own page, another by its name on /catalog, all on Day's first page. */
export function catalogHref(name: string | null, stay: StayAsked): string {
  const city = name ? cityByName(name) : null
  if (city) return `/${city.slug}${catalogSearch(null, stay)}`
  return name ? `/catalog${catalogSearch(name, stay)}` : `/${catalogSearch(null, stay)}`
}
