import { catalogSearch } from './public-stay'

/** A city of Kazakhstan: its page in Day's catalogue (/<slug>), its name as a flat's address
 *  bears it (in Russian), for the Russian heading the name after «в», and its name in Kazakh. */
export type City = { slug: string; name: string; inRu: string; kk: string }

// The cities a flat's address offers, so that everyone writes one spelling, and the catalogue's
// own page of each at /<slug>, beside the companies' sites (the owner's choice, 10 Dec 2026).
// The server keeps these words from any company (RESERVED_SLUGS); tests/unit/guest-links.spec.ts
// holds the lists together. A city typed another way has no page: the catalogue finds it by name.
export const CITIES: City[] = [
  { slug: 'almaty', name: 'Алматы', inRu: 'в\u00a0Алматы', kk: 'Алматы' },
  { slug: 'astana', name: 'Астана', inRu: 'в\u00a0Астане', kk: 'Астана' },
  { slug: 'shymkent', name: 'Шымкент', inRu: 'в\u00a0Шымкенте', kk: 'Шымкент' },
  { slug: 'karaganda', name: 'Караганда', inRu: 'в\u00a0Караганде', kk: 'Қарағанды' },
  { slug: 'aktobe', name: 'Актобе', inRu: 'в\u00a0Актобе', kk: 'Ақтөбе' },
  { slug: 'atyrau', name: 'Атырау', inRu: 'в\u00a0Атырау', kk: 'Атырау' },
  { slug: 'aktau', name: 'Актау', inRu: 'в\u00a0Актау', kk: 'Ақтау' },
  { slug: 'pavlodar', name: 'Павлодар', inRu: 'в\u00a0Павлодаре', kk: 'Павлодар' },
  { slug: 'taraz', name: 'Тараз', inRu: 'в\u00a0Таразе', kk: 'Тараз' },
  { slug: 'oskemen', name: 'Усть-Каменогорск', inRu: 'в\u00a0Усть-Каменогорске', kk: 'Өскемен' },
  { slug: 'semey', name: 'Семей', inRu: 'в\u00a0Семее', kk: 'Семей' },
  { slug: 'kostanay', name: 'Костанай', inRu: 'в\u00a0Костанае', kk: 'Қостанай' },
  { slug: 'oral', name: 'Уральск', inRu: 'в\u00a0Уральске', kk: 'Орал' },
  { slug: 'kyzylorda', name: 'Кызылорда', inRu: 'в\u00a0Кызылорде', kk: 'Қызылорда' },
  { slug: 'petropavl', name: 'Петропавловск', inRu: 'в\u00a0Петропавловске', kk: 'Петропавл' },
  { slug: 'turkistan', name: 'Туркестан', inRu: 'в\u00a0Туркестане', kk: 'Түркістан' },
  { slug: 'kokshetau', name: 'Кокшетау', inRu: 'в\u00a0Кокшетау', kk: 'Көкшетау' },
]

export const cityBySlug = (slug: string) => CITIES.find((city) => city.slug === slug) ?? null

/** The city of this name, as the catalogue spells cities (case and spaces aside). */
export const cityByName = (name: string) => {
  const asked = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru')
  return CITIES.find((city) => city.name.toLocaleLowerCase('ru') === asked) ?? null
}

/** A city's name for a guest reading in `locale`: in Russian, in Kazakh, else as its address has it
 *  («Almaty»); one Day does not know stays as its flats spell it. */
export function cityLabel(name: string, locale: string): string {
  const city = locale.startsWith('ru') ? null : cityByName(name)
  if (!city) return name
  return locale.startsWith('kk') ? city.kk : city.slug[0].toUpperCase() + city.slug.slice(1)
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
