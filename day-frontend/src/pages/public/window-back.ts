import { useEffect, useRef } from 'react'

/** The phone's Back closes the window on top of a guest page (a sheet, a photo, a form in place of a list) and
 *  not the page under it. While any window is open, one entry of the browser's history stands for them all; it
 *  goes with the last one. The router is not told: the page under a window stays the same page. */

const MARK = 'guestWindow'
// How long a page asked to leave for WhatsApp is let go in peace.
const LEAVING_MS = 2000

const open: { close: () => void }[] = []
let marked = false
let leaving = false

function mark() {
  // The router wraps window.history's own pushState to hear of new pages: this is none.
  History.prototype.pushState.call(window.history, { ...window.history.state, [MARK]: true }, '')
  marked = true
}

/** Once the windows of this moment have opened and closed: one that gives way to another keeps the entry. */
function settle() {
  window.setTimeout(() => {
    if (open.length > 0) {
      if (!marked) mark()
    } else if (marked && !leaving) {
      marked = false
      window.history.back()
    }
  })
}

window.addEventListener('popstate', () => {
  if (!marked || window.history.state?.[MARK]) return
  marked = false
  // The rest, if any, get their entry again once the top one is gone (settle).
  open[open.length - 1]?.close()
})

export function useBackCloses(onClose: () => void, active = true) {
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (!active) return
    const one = { close: () => close.current() }
    open.push(one)
    settle()
    return () => {
      open.splice(open.indexOf(one), 1)
      settle()
    }
  }, [active])
}

/** Telegram's own Back button: true when it closed a window, and the page is to stay. */
export function backClosedWindow(): boolean {
  if (open.length === 0) return false
  if (marked) window.history.back()
  else open[open.length - 1].close()
  return true
}

/** Off to WhatsApp from a window that closes at the same moment: its step back in the history would call the
 *  move off. Where another app took the link and the page is still here, the entry goes a little later. */
export function leaveFor(url: string) {
  leaving = true
  window.location.assign(url)
  window.setTimeout(() => {
    leaving = false
    settle()
  }, LEAVING_MS)
}
