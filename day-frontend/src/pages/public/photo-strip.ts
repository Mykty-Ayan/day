/** Turns a strip of photos by one, either way; right to left, the scroll runs below zero.
 *  To the photo by its place, not by a step: a step taken while the last one still
 *  slides would stop at the photo it is passing (each photo stops the scroll). The photo
 *  it slides to is kept on the strip, so quick presses each count, until the guest
 *  takes the strip in hand (`letGo`). */
export function turnPhoto(strip: HTMLElement | null, by: 1 | -1) {
  if (!strip) return
  const rtl = getComputedStyle(strip).direction === 'rtl'
  const now = Math.round(Math.abs(strip.scrollLeft) / strip.clientWidth)
  const from = strip.dataset.turning === undefined ? now : Number(strip.dataset.turning)
  const to = Math.min(Math.max(from + by, 0), strip.children.length - 1)
  strip.dataset.turning = String(to)
  strip.scrollTo({ left: to * strip.clientWidth * (rtl ? -1 : 1), behavior: 'smooth' })
}

/** The guest swipes or scrolls the strip: a turn kept on it is over. */
export const letGo = { onPointerDown: forget, onTouchStart: forget, onWheel: forget }
function forget(e: { currentTarget: HTMLElement }) {
  delete e.currentTarget.dataset.turning
}

/** The photo a strip shows, as it scrolls; there, a turn is over. */
export function photoAt(strip: HTMLElement): number {
  const at = Math.round(Math.abs(strip.scrollLeft) / strip.clientWidth)
  if (strip.dataset.turning === String(at) && Math.abs(Math.abs(strip.scrollLeft) - at * strip.clientWidth) < 2) delete strip.dataset.turning
  return at
}
