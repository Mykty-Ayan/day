import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, Send, Smartphone } from 'lucide-react'
import { getGuestBot, getMe, signIn, type GuestMe } from '../../api/guest-app'
import { markGuestApp } from '../../lib/guest-app'
import { botLink, isNoPhone, waitForNumber } from '../../lib/guest-me'
import { DAY_PALETTE, retryNetwork, type GuestLanguage } from '../../lib/public-stay'
import { initTelegram, isInsideTelegram, openTelegramChat, requestContact } from '../../lib/telegram'
import { GuestFrame, LoadFailed } from './GuestFrame'
import { useScrollRestoring } from './guest-app-hooks'
import { hasPickedLanguage, turnGuestPage } from './guest-language'
import { GuestTabBar } from './GuestTabBar'
import { MUTE } from './look'

const BIG_ICON = 'mx-auto mb-5 flex h-[88px] w-[88px] items-center justify-center rounded-full bg-white'
const TITLE = 'font-guest-display px-5 text-center text-[28px] font-bold leading-[1.1] tracking-[-0.03em]'
const BUTTON = 'flex h-[52px] items-center justify-center gap-2 rounded-full px-[22px] text-base font-semibold'

/** The guest's cabinet (/me/…) as one shell for its pages: the sign-in from Telegram and what
 *  the guest sees until it is done (signing in, sharing the number, opening Telegram, a failed
 *  load), then the page. The page keeps the room at the bottom for the tab bar. */
export default function GuestCabinet({ children }: { children: (me: GuestMe, locale: string) => ReactNode }) {
  // From here on this tab is the guests' app: the pages after this one (the catalogue, a flat) see the mark.
  // Before the frame, which reads it: writing it is the same every time.
  if (isInsideTelegram()) markGuestApp()
  // And the router puts a page's scroll back for Back (its public field; App.tsx sets it after a reload).
  useScrollRestoring()
  return (
    <GuestFrame only={['ru', 'kz', 'en']} personal wide="column" brand>
      {(locale) => <Gate locale={locale}>{children}</Gate>}
    </GuestFrame>
  )
}

function Gate({ locale, children }: { locale: string; children: (me: GuestMe, locale: string) => ReactNode }) {
  const { t, i18n } = useTranslation()
  const inside = isInsideTelegram()
  const me = useQuery({ queryKey: ['guest-me'], queryFn: getMe, enabled: inside, retry: retryNetwork })

  useEffect(() => {
    initTelegram()
  }, [])

  // A guest who picked no language is shown the account's: the page opened in Telegram's before it knew it.
  const accountLanguage = me.data?.language
  useEffect(() => {
    if (accountLanguage && !hasPickedLanguage() && accountLanguage !== i18n.language && ['ru', 'kz', 'en'].includes(accountLanguage)) {
      turnGuestPage(accountLanguage as GuestLanguage)
    }
  }, [accountLanguage, i18n])

  if (!inside) return <OpenInTelegram />
  if (me.isPending) return <p className={`p-6 text-sm ${MUTE}`}>{t('guestMe.signingIn')}</p>
  if (isNoPhone(me.error)) return <SharePhone onSignedIn={() => void me.refetch()} />
  if (!me.data) return <LoadFailed error={me.error} onRetry={() => void me.refetch()} gone={{}} />
  return (
    <div style={DAY_PALETTE} className="pb-[calc(112px+env(safe-area-inset-bottom))]">
      {children(me.data, locale)}
      <GuestTabBar />
    </div>
  )
}

/** The bot's chat, for the screens that link to it. */
function useBotLink(enabled = true) {
  const bot = useQuery({ queryKey: ['guest-bot'], queryFn: getGuestBot, enabled, staleTime: Infinity, retry: retryNetwork })
  return botLink(bot.data ?? null)
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/** No number for this Telegram yet: ask for it through Telegram's own popup, then wait for the bot to save it. */
function SharePhone({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation()
  const [waiting, setWaiting] = useState(false)
  const [hint, setHint] = useState(false)
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const chat = useBotLink(hint)

  async function share() {
    const shared = await requestContact()
    // A client without the popup: the chat is the only way. A «no» leaves the screen as it was.
    if (shared === 'unsupported') return setHint(true)
    if (!shared) return
    setWaiting(true)
    setHint(false)
    const signedIn = await waitForNumber(() => signIn().then(() => true, () => false), sleep, () => gone.current)
    if (gone.current) return
    if (signedIn) return onSignedIn()
    setWaiting(false)
    setHint(true)
  }

  return (
    <div className="pt-12">
      <div className={BIG_ICON}>
        <Smartphone className="h-[38px] w-[38px]" aria-hidden />
      </div>
      <h1 className={TITLE}>{t('guestMe.shareTitle')}</h1>
      <p className={`px-8 pt-3 text-center text-base leading-normal ${MUTE}`}>{t('guestMe.shareText')}</p>
      <div className="flex flex-col gap-3 px-4 pt-6">
        <button
          type="button"
          onClick={() => void share()}
          disabled={waiting}
          className={`${BUTTON} ${waiting ? 'bg-[#E1E1E8] text-[#4A4A52]' : 'bg-[#111114] text-white'}`}
        >
          {waiting ? t('guestMe.waitingNumber') : t('guestMe.shareButton')}
        </button>
        {hint && (
          <div role="status" className="rounded-[22px] bg-white px-[18px] py-4">
            <p className="text-sm text-[#2A2A30]">{t('guestMe.chatHint')}</p>
            {chat && (
              <button
                type="button"
                onClick={() => openTelegramChat(chat)}
                className="mt-1 inline-flex h-11 items-center gap-1.5 text-[15px] font-semibold text-[var(--accent)]"
              >
                {t('guestMe.openChat')}
                <ArrowUpRight className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** /me in a plain browser: the cabinet needs Telegram's sign-in, so the page points at the bot. */
function OpenInTelegram() {
  const { t } = useTranslation()
  const chat = useBotLink()
  return (
    <div className="pt-6">
      <div className={BIG_ICON}>
        <Send className="h-[38px] w-[38px]" aria-hidden />
      </div>
      <h1 className={TITLE}>{t('guestMe.openTitle')}</h1>
      <p className={`px-8 pt-3 text-center text-base leading-normal ${MUTE}`}>{t('guestMe.openText')}</p>
      <div className="flex flex-col gap-3 px-4 pt-6">
        {chat && (
          <a href={chat} className={`${BUTTON} bg-[#111114] text-white`}>
            <Send className="h-[18px] w-[18px]" aria-hidden />
            {t('guestMe.openInTelegram')}
          </a>
        )}
        <Link to="/" className={`${BUTTON} bg-white text-[#111114]`}>
          {t('guestMe.findFlat')}
        </Link>
      </div>
    </div>
  )
}
