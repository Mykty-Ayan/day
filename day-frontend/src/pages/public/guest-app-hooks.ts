import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { getGuestBot } from '../../api/guest-app'
import { goPath, inGuestApp } from '../../lib/guest-app'
import { botLink } from '../../lib/guest-me'
import { retryNetwork } from '../../lib/public-stay'
import { showBackButton } from '../../lib/telegram'
import { backClosedWindow } from './window-back'

/** Telegram's Back button for a page on top of the tabs (a flat, a company, a booking): back inside the app when
 *  there is somewhere to go, else to the cabinet's first page. Only in the app; the tab pages show none. */
export function useAppBack() {
  const router = useRouter()
  useEffect(() => {
    if (!inGuestApp()) return
    return showBackButton(() => {
      if (backClosedWindow()) return
      // A page opened by the bot's button replaced the first entry: nothing is behind it.
      if (router.history.canGoBack()) router.history.back()
      else router.history.replace('/me')
    })
  }, [router])
}

/** `/me?go=<path>`: once the guest is signed in, move to the path (replacing the entry, so Back does not return
 *  to a page that only forwards); a value that is not safe opens `/me`. True while the address still holds `go`,
 *  so the page does not flash. */
export function useGoTo(): boolean {
  const router = useRouter()
  const going = useRouterState({ select: (state) => new URLSearchParams(state.location.searchStr).has('go') })
  const raw = useRef(new URLSearchParams(window.location.search).get('go'))
  const started = useRef(false)
  useEffect(() => {
    if (!going || started.current) return
    started.current = true
    router.history.replace(goPath(raw.current, window.location.origin) ?? '/me')
  }, [going, router])
  return going
}

/** The app starts: the router keeps a record of each page's scroll from now on (App.tsx keeps it after a reload). */
export function useScrollRestoring() {
  const router = useRouter()
  useEffect(() => {
    turnOn(router)
  }, [router])
}

function turnOn(router: { isScrollRestoring: boolean }) {
  router.isScrollRestoring = true
}

/** The bot's chat, for the screens that link to it; null until the server names the bot, and when it names none or
 *  the answer failed. `enabled` false asks nothing. */
export function useBotLink(enabled = true) {
  const bot = useQuery({ queryKey: ['guest-bot'], queryFn: getGuestBot, enabled, staleTime: Infinity, retry: retryNetwork })
  return botLink(bot.data ?? null)
}

/** Whether a hold's time is over, looked at every ten seconds while the page is open. */
export function useRanOut(expiresAt: string | null): boolean {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(tick)
  }, [])
  return expiresAt !== null && now > Date.parse(expiresAt)
}
