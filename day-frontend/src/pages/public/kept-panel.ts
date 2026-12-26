import type { GuestPanel } from '../../api/public'

/** The guest's page as it last came, kept on this phone until check-out: at a door with no network the code
 *  and the address are there. Only for the guest's own link, and gone with the stay. */
export interface KeptPanel {
  at: number
  panel: GuestPanel
}

const key = (code: string) => `guest-panel:${code}`

export function keepPanel(code: string, panel: GuestPanel, at: number) {
  try {
    const over = panel.closed || !panel.booking || (panel.now ?? panel.today) >= panel.booking.check_out
    if (over) localStorage.removeItem(key(code))
    else localStorage.setItem(key(code), JSON.stringify({ at, panel } satisfies KeptPanel))
  } catch {
    // A private window or no room: the page needs the network, as before.
  }
}

export function forgetPanel(code: string) {
  try {
    localStorage.removeItem(key(code))
  } catch {
    // Nothing was kept.
  }
}

export function keptPanel(code: string): KeptPanel | null {
  try {
    const kept = JSON.parse(localStorage.getItem(key(code)) ?? 'null') as KeptPanel | null
    // The phone's clock may be in another zone: a day over the check-out is past it in any.
    if (kept?.panel.booking && Date.now() < Date.parse(kept.panel.booking.check_out) + 86_400_000) return kept
    forgetPanel(code)
  } catch {
    // Not readable: as if nothing was kept.
  }
  return null
}

const leftKey = (code: string) => `guest-left:${code}`

/** «I have left» was told from this phone: said again after WhatsApp and a reload, not asked again. */
export function keepToldLeft(code: string) {
  try {
    sessionStorage.setItem(leftKey(code), '1')
  } catch {
    // The page tells it until it is closed.
  }
}

export function toldLeft(code: string): boolean {
  try {
    return sessionStorage.getItem(leftKey(code)) === '1'
  } catch {
    return false
  }
}
