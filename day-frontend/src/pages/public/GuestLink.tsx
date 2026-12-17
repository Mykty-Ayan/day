import type { ComponentProps } from 'react'
import { useRouter } from '@tanstack/react-router'
import { inGuestApp } from '../../lib/guest-app'
import { isInsideTelegram } from '../../lib/telegram'

/** A link to a page of Day's own for guests. Outside the guests' app it is a plain `<a>`; inside, a plain left click
 *  moves within the app, with no reload: a full load of the catalogue or a flat's page has no Telegram SDK, which
 *  loses the sign-in. A click with a key held, or a middle click, stays the browser's. Telegram's own «Reload page»
 *  loads such a page with the mark kept and the SDK gone: then the browser loads the address in full, and `/me`
 *  (from index.html, which has the SDK) signs the guest in again. */
export function GuestLink({ href, onClick, ...rest }: ComponentProps<'a'> & { href: string }) {
  const router = useRouter()
  return (
    <a
      href={href}
      {...rest}
      onClick={(event) => {
        onClick?.(event)
        const plain = event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        if (event.defaultPrevented || !plain || !inGuestApp() || !isInsideTelegram() || (rest.target && rest.target !== '_self')) return
        event.preventDefault()
        router.history.push(href)
      }}
    />
  )
}
