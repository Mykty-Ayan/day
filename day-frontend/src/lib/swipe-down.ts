/** A drag down closes a full-screen photo, as in a phone's gallery. The rules, apart from the screen. */

/** Movement, in px, after which the direction of a drag is decided, once. */
export const SWIPE_DECIDE = 10
/** A drag down this far closes. */
export const SWIPE_CLOSE = 100
/** A quicker flick closes after a shorter way: px per ms, and the least way for it. */
const FLICK_SPEED = 0.5
const FLICK_WAY = 30

/** The page pinch-zoomed past this is zoomed: a drag then moves the photo about, it is not a swipe. */
export const ZOOMED_SCALE = 1.05

/** What a drag is, after its first few px: `wait` (too short to tell), `down` (ours), `other` (a turn of the photos, an upward drag, any drag on a zoomed page). */
export function swipeAxis(dx: number, dy: number, zoomed = false): 'wait' | 'down' | 'other' {
  if (zoomed) return 'other'
  if (Math.hypot(dx, dy) < SWIPE_DECIDE) return 'wait'
  return dy > 0 && dy > Math.abs(dx) ? 'down' : 'other'
}

/** What a finger lifted after moving `dx`, `dy` in `ms` means: close the photo, let it spring back, or not a swipe down at all. */
export function swipeVerdict(dx: number, dy: number, ms: number, zoomed = false): 'close' | 'back' | 'not-mine' {
  if (swipeAxis(dx, dy, zoomed) !== 'down') return 'not-mine'
  if (dy >= SWIPE_CLOSE) return 'close'
  return dy >= FLICK_WAY && dy / Math.max(ms, 1) >= FLICK_SPEED ? 'close' : 'back'
}
