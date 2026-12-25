import { useEffect, useState } from 'react'
import { stickerSecret, withoutSticker } from '../../lib/public-stay'

const storageKey = (code: string) => `sticker:${code}`

function kept(code: string): string | null {
  try {
    return sessionStorage.getItem(storageKey(code))
  } catch {
    return null
  }
}

/** The secret of the sticker in the flat this page was opened with, null without one. It leaves the
 *  address at once: a link copied from the address bar, the browser's history and the page's
 *  statistics do not carry it. The tab keeps it, for a reload or a move to the site's new address. */
export function useSticker(code: string): string | null {
  const [sticker] = useState(() => stickerSecret(window.location.search) ?? kept(code))
  useEffect(() => {
    const secret = stickerSecret(window.location.search)
    if (!secret) return
    try {
      sessionStorage.setItem(storageKey(code), secret)
    } catch {
      // A private window: after a reload the guest taps the sticker again.
    }
    window.history.replaceState(window.history.state, '', withoutSticker(window.location.href))
  }, [code])
  return sticker
}
