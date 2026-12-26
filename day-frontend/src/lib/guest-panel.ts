/** The rules of a guest's own page (/g/<code>): which WhatsApp buttons fit the
 *  stay today, what each one says, and the map links. Kept apart to be tested. */

import type { GuestMedia, GuestPanel } from '../api/public'

export type PanelButton =
  | 'pay'
  | 'earlyCheckIn'
  | 'cannotGetIn'
  | 'extend'
  | 'lateCheckOut'
  | 'cleaning'
  | 'broken'
  | 'documents'
  | 'changeDates'
  | 'cancel'
  | 'checkedOut'
  | 'question'

/** The stay against the company's day: before arrival, the arrival day, living
 *  in it, the departure day. Checked in counts as living in it, whatever the date. */
export type Stage = 'before' | 'arrival' | 'stay' | 'departure'

export function stageOf(panel: GuestPanel): Stage | null {
  const b = panel.booking
  if (!b) return null
  const today = panel.today
  const arrival = b.check_in.slice(0, 10)
  const departure = b.check_out.slice(0, 10)
  if (today >= departure) return today === departure ? 'departure' : null
  if (b.status === 'checked_in') return today === arrival ? 'arrival' : 'stay'
  if (today < arrival) return 'before'
  return today === arrival ? 'arrival' : 'stay'
}

export const nightsOf = (b: NonNullable<GuestPanel['booking']>) =>
  Math.round((Date.parse(b.check_out.slice(0, 10)) - Date.parse(b.check_in.slice(0, 10))) / 86_400_000)

/** The buttons of table 5.1 of the spec, in the order they are shown. */
export function panelButtons(panel: GuestPanel): PanelButton[] {
  const b = panel.booking
  if (!panel.company?.whatsapp || !b) return []
  // A stay that is over still needs its documents for the books; a cancelled one does not.
  if (panel.closed) return b.status === 'cancelled' ? ['question'] : ['documents', 'question']
  const stage = stageOf(panel)
  const living = stage === 'arrival' || stage === 'stay'
  const coming = b.status !== 'checked_in' && (stage === 'before' || stage === 'arrival')
  const shown: [PanelButton, boolean][] = [
    ['pay', b.remaining > 0],
    ['cannotGetIn', living],
    // On the day itself too, until the hour of check-in has come (or the guest is in).
    ['earlyCheckIn', b.status === 'confirmed' && (stage === 'before' || (stage === 'arrival' && (panel.now ?? '') < b.check_in))],
    ['extend', living],
    ['lateCheckOut', living || (stage === 'departure' && Boolean(panel.late_check_out))],
    ['cleaning', living && nightsOf(b) >= 2],
    ['broken', living],
    ['checkedOut', stage === 'departure'],
    // Until the guest is in: the dates and the booking itself, agreed in the chat.
    ['changeDates', coming],
    ['cancel', coming],
    ['documents', b.status !== 'cancelled'],
    ['question', true],
  ]
  return shown.filter(([, on]) => on).map(([key]) => key)
}

/** «I have left» on the departure day: with or without the company's WhatsApp, the host
 *  must hear of it and the flat must get its cleaning. */
export function canReportLeaving(panel: GuestPanel): boolean {
  return Boolean(panel.booking) && !panel.closed && stageOf(panel) === 'departure'
}

/** wa.me with the text: every message names the guest, the flat and the dates. */
export function waLink(phone: string, text: string): string {
  return `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
}

export type MapLink = { map: 'map2gis' | 'mapYandex' | 'mapGoogle'; url: string }

// Whose map a link the owner pasted is of, by its address.
const MAP_HOSTS: [MapLink['map'], RegExp][] = [
  ['map2gis', /^https?:\/\/([\w-]+\.)*2gis\.[a-z]+\//i],
  ['mapYandex', /^https?:\/\/([\w-]+\.)*yandex\.[a-z.]+\//i],
  ['mapGoogle', /^https?:\/\/(([\w-]+\.)*google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps)/i],
]

/** 2GIS, Yandex and Google, by the point when the flat has one, else by the address. A link the owner
 *  saved (`map_url`) is exact, to the entrance: it takes its own map's button, never a fourth one. */
export function mapLinks(flat: { address: string | null; latitude?: number | null; longitude?: number | null; map_url?: string | null }): MapLink[] {
  const { latitude: lat, longitude: lon, address, map_url: saved } = flat
  const point = lat != null && lon != null
  const own = saved ? MAP_HOSTS.find(([, host]) => host.test(saved))?.[0] : undefined
  const q = encodeURIComponent(address ?? '')
  const links: MapLink[] =
    point || address
      ? [
          { map: 'map2gis', url: point ? `https://2gis.kz/geo/${lon},${lat}` : `https://2gis.kz/search/${q}` },
          { map: 'mapYandex', url: point ? `https://yandex.kz/maps/?pt=${lon},${lat}&z=17` : `https://yandex.kz/maps/?text=${q}` },
          { map: 'mapGoogle', url: `https://www.google.com/maps/search/?api=1&query=${point ? `${lat},${lon}` : q}` },
        ]
      : []
  if (!own) return links
  const exact: MapLink = { map: own, url: saved! }
  return links.length ? links.map((link) => (link.map === own ? exact : link)) : [exact]
}

// When the server signed a link: its own clock, whatever the phone's says.
function signedAt(url: string): number | null {
  const at = /[?&]X-Amz-Date=(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/.exec(url)?.slice(1).map(Number)
  return at ? Date.UTC(at[0], at[1] - 1, at[2], at[3], at[4], at[5]) : null
}
// A link lives an hour (CHECKIN_PHOTO_LINK_SECONDS): kept while a quarter of it is left.
const LINK_KEPT_MS = 45 * 60_000

/** Each answer signs the links of the check-in photos and videos anew. A guest goes to the map and back
 *  all the way to the door: the links the phone has loaded stay while they are good, or every return
 *  would load the videos over again. */
export function keepLinks(fresh: GuestPanel, had: GuestPanel | undefined): GuestPanel {
  const file = (url: string) => url.split('?')[0]
  const old = new Map([had?.path, had?.access?.door, had?.access?.howto].flatMap((items) => items ?? []).map((m) => [file(m.url), m.url]))
  const keep = (items: GuestMedia[] | undefined) =>
    items?.map((m) => {
      const before = old.get(file(m.url))
      const from = before ? signedAt(before) : null
      const to = signedAt(m.url)
      return before && from !== null && to !== null && to - from < LINK_KEPT_MS ? { ...m, url: before } : m
    })
  return { ...fresh, path: keep(fresh.path), access: fresh.access && { ...fresh.access, door: keep(fresh.access.door), howto: keep(fresh.access.howto) } }
}

/** When the way in opens, as the company's local time (YYYY-MM-DDTHH:mm): N hours
 *  before check-in. Shown on the locked card next to the payment it also waits for. */
export function accessOpensAt(panel: GuestPanel): string | null {
  const b = panel.booking
  if (!b) return null
  // The stored times carry no zone: the arithmetic stays in that same wall clock.
  const [day, time] = b.check_in.slice(0, 16).split('T')
  const at = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), +time.slice(0, 2), +time.slice(3, 5)))
  at.setUTCHours(at.getUTCHours() - panel.lead_hours)
  return at.toISOString().slice(0, 16)
}

/** Whether the hours before check-in have come: the company's day decides, and on
 *  that very day the phone's clock (HH:mm). Only for the locked card's checklist;
 *  the server alone decides whether the way in is sent. */
export function accessTimeReached(panel: GuestPanel, clock: string): boolean {
  const opens = accessOpensAt(panel)
  if (!opens) return false
  const day = opens.slice(0, 10)
  return day < panel.today || (day === panel.today && opens.slice(11, 16) <= clock)
}
