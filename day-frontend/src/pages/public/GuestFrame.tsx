import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isAxiosError } from 'axios'
import { Globe } from 'lucide-react'
import { useStylesheet } from '../../hooks/useStylesheet'
import i18n from '../../i18n'
import { loadClarity, MASK } from '../../lib/clarity'
import { accountLanguage, inGuestApp } from '../../lib/guest-app'
import { startLanguage, type GuestLanguage } from '../../lib/public-stay'
import { telegramLanguage } from '../../lib/telegram'
import { FrameWide, WIDE_FRAME } from './frame-width'
import { GuestLink } from './GuestLink'
import { Sheet } from './Sheet'
import { LANGUAGES, LANGUAGE_PICKED, pickGuestLanguage } from './guest-language'

// Written right to left: the page turns with the text.
const RIGHT_TO_LEFT: GuestLanguage[] = ['ar']

// The guest pages' own languages, a chunk each: the operator's app never loads them.
const BUNDLES = import.meta.glob<{ default: object }>('../../locales/guest/*.json')

/** Show the page in `language` once its strings are here; false when another pick
 *  came meanwhile (`stale`), which then wins: a slow bundle never overrides it. */
async function showIn(language: GuestLanguage, stale: () => boolean): Promise<boolean> {
  const bundle = BUNDLES[`../../locales/guest/${language}.json`]
  if (bundle && !i18n.hasResourceBundle(language, 'translation')) {
    const strings = (await bundle()).default
    i18n.addResourceBundle(language, 'translation', strings, true, true)
  }
  if (stale()) return false
  await i18n.changeLanguage(language)
  return !stale()
}

function savedLanguage(): string | null {
  try {
    return localStorage.getItem('guest-language')
  } catch {
    return null
  }
}

/** A guest page's frame: the language picker on top, the page in the guest's
 *  language (the phone's, or the one picked here) below. `only`: a page written in
 *  fewer languages offers just those, and English for any other. `overlay`: the
 *  picker floats over the page's own header photo instead of a bar above it;
 *  'page': at the top end of the page itself, by the page's own greeting.
 *  `personal`: the page is one guest's (their booking, their offer): recordings
 *  keep its layout and taps, never its text. `wide`: the page is laid out for a tablet and
 *  a laptop too; 'column': it grows to a tablet's column (720px) and no wider, as an app the
 *  guest keeps open; else it stays a phone-wide column on any screen. */
// The guest pages' heading font: loaded with the first guest page.
const DISPLAY_FONT = 'https://fonts.googleapis.com/css2?family=Onest:wght@600;700&display=swap'

// What the phone draws around a guest page: the browser's bar in the page's own grey, and the page under the
// home bar, where env(safe-area-inset-bottom) then has its value; the keyboard shortens the page, so a window's foot stays over it. Set while a guest page is open: index.html,
// which serves /g/ and /me as well, is the cabinet's too.
const SHELL = { viewport: 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content', 'theme-color': '#EDEDF2' }
function usePhoneShell() {
  useEffect(() => {
    const undo = Object.entries(SHELL).map(([name, content]) => {
      const had = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
      const meta = had ?? document.head.appendChild(Object.assign(document.createElement('meta'), { name }))
      const before = meta.content
      meta.content = content
      return () => (had ? void (had.content = before) : meta.remove())
    })
    return () => undo.forEach((back) => back())
  }, [])
}

export function GuestFrame({
  children,
  only,
  overlay = false,
  personal = false,
  wide = false,
  brand = false,
}: {
  children: (locale: string) => ReactNode
  only?: GuestLanguage[]
  overlay?: boolean | 'page'
  personal?: boolean
  wide?: boolean | 'column'
  /** Day's mark at the start of the bar, as in the guests' app. */
  brand?: boolean
}) {
  const { t } = useTranslation()
  const frame = useRef<HTMLDivElement>(null)
  const [frameWide, setFrameWide] = useState(false)
  // Measured before the first paint: a laptop does not see the phone's layout flash.
  useLayoutEffect(() => {
    const el = frame.current
    if (wide !== true || !el) return
    const observer = new ResizeObserver(([entry]) => setFrameWide(entry.contentRect.width >= WIDE_FRAME))
    observer.observe(el)
    return () => observer.disconnect()
  }, [wide])
  useStylesheet(DISPLAY_FONT)
  usePhoneShell()
  useEffect(() => loadClarity(), [])
  const languages = only ? LANGUAGES.filter((l) => only.includes(l.code)) : LANGUAGES
  const [language, setLanguage] = useState<GuestLanguage>(() => {
    const app = inGuestApp()
    const picked = startLanguage({
      saved: savedLanguage(),
      account: app ? accountLanguage() : null,
      telegram: app ? telegramLanguage() : null,
      browser: typeof navigator === 'undefined' ? null : navigator.language,
    })
    return !only || only.includes(picked) ? picked : 'en'
  })
  // The language on screen: the page waits for a picked one's strings, not to flash another.
  // Already on screen when the page opens in the language the app is in: a move inside the app does not blink, and
  // the page is whole when the router puts the scroll back.
  const [shown, setShown] = useState<GuestLanguage | null>(() => (i18n.language === language && i18n.hasResourceBundle(language, 'translation') ? language : null))
  const [picking, setPicking] = useState(false)
  const languageButton = useRef<HTMLButtonElement>(null)
  // The i18n instance itself, not the hook's: the hook hands a new wrapper on every
  // change of language, which would run this twice for each pick.
  useEffect(() => {
    let current = true
    showIn(language, () => !current)
      .then((done) => {
        if (!done) return
        setShown(language)
        document.documentElement.lang = language === 'kz' ? 'kk' : language
        document.documentElement.dir = RIGHT_TO_LEFT.includes(language) ? 'rtl' : 'ltr'
      })
      // A bundle that did not load (the network): English, which every page has, and
      // the picker says so; a pick again tries the bundle again.
      .catch(() => {
        if (current) setLanguage('en')
      })
    return () => {
      current = false
    }
  }, [language])
  // A picker of the page's own (pickGuestLanguage) turns the frame too.
  useEffect(() => {
    const picked = (event: Event) => setLanguage((event as CustomEvent<GuestLanguage>).detail)
    window.addEventListener(LANGUAGE_PICKED, picked)
    return () => window.removeEventListener(LANGUAGE_PICKED, picked)
  }, [])
  const locale = LANGUAGES.find((l) => l.code === shown)?.locale ?? 'ru-RU'

  function closeLanguages() {
    setPicking(false)
    languageButton.current?.focus()
  }

  function choose(next: GuestLanguage) {
    closeLanguages()
    // A save to the account that fails changes nothing the guest sees: the pick holds on this phone.
    pickGuestLanguage(next)?.catch(() => {})
  }

  return (
    // The guest mockups' page (28.10): light grey under white cards, a phone-wide column; a wide
    // page grows with the screen to a laptop's width. Its parts follow the frame (@container/guest).
    <div className="guest-page flow-root min-h-screen bg-[#EDEDF2] text-[#111114]">
      <div ref={frame} className={`@container/guest group/frame relative mx-auto max-w-[480px] ${wide === 'column' ? 'md:max-w-[720px]' : wide ? 'md:max-w-[1240px] md:px-4' : ''}`}>
        <header
          className={
            // The frame is a container (@container/guest): the page's top margin stays inside it,
            // so an overlay counts that margin itself. A wide frame's padding moves the cards in by 16px.
            overlay === 'page'
              ? `absolute end-4 top-4 z-20 ${wide === true ? 'md:end-6' : ''}`
              : overlay
              ? // Over the page's photo, inside its rounded frame: 8px of the photo's margin, then 16px down and in, as the buttons at its start.
                `absolute end-6 top-6 z-20 ${wide === true ? 'md:end-10' : ''}`
              : `flex items-center px-4 ${brand ? 'h-20 justify-between' : 'h-14 justify-end'} ${wide === true ? 'md:px-2' : ''}`
          }
        >
          {brand && (
            <span className="flex items-center gap-3">
              <span aria-hidden className="flex h-11 w-11 items-center justify-center rounded-full bg-[#111114] text-lg font-bold text-white">D</span>
              <b className="text-base">Day</b>
            </span>
          )}
          <button
            ref={languageButton}
            type="button"
            onClick={() => setPicking(true)}
            aria-label={`${t('guest.language')}: ${LANGUAGES.find((l) => l.code === language)?.name}`}
            className={
              overlay && overlay !== 'page'
                ? // A page with no photo under it (data-held: the hold's page) has no glass to float on: the plain button there.
                  'flex h-11 items-center gap-2 rounded-full border border-white/30 bg-black/40 px-4 text-sm font-semibold text-white backdrop-blur-md group-has-[[data-held]]/frame:border-transparent group-has-[[data-held]]/frame:bg-white group-has-[[data-held]]/frame:text-[#111114]'
                : 'flex h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold'
            }
          >
            <Globe className="h-5 w-5" aria-hidden />
            {language.toUpperCase()}
          </button>
        </header>
        <div {...(personal ? MASK : {})}>
          <FrameWide.Provider value={frameWide}>{shown === null ? <p className="p-6 text-sm text-[#6B6B74]">…</p> : children(locale)}</FrameWide.Provider>
        </div>
      </div>
      {picking && (
        <Sheet title={t('guest.language')} width="sm" onClose={closeLanguages}>
          <div role="radiogroup" aria-label={t('guest.language')} className="flex flex-col">
            {languages.map((l) => (
              <button
                key={l.code}
                type="button"
                role="radio"
                aria-checked={l.code === language}
                autoFocus={l.code === language}
                onClick={() => choose(l.code)}
                className={`flex min-h-[48px] items-center justify-between rounded-[20px] px-3 text-start text-base ${l.code === language ? 'bg-[#F3F3F6] font-semibold' : ''}`}
              >
                {l.name}
                {l.code === language && <span aria-hidden className="text-accent">✓</span>}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  )
}

/** A page that did not load: what a dead link means (`gone`, by HTTP status) and where to go from it
 *  (`children`), or that the network failed, with a button to try again. */
export function LoadFailed({ error, onRetry, gone, page = false, children }: { error: unknown; onRetry: () => void; gone: Record<number, string>; page?: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  const status = isAxiosError(error) ? error.response?.status : undefined
  const told = status !== undefined ? gone[status] : undefined
  if (told !== undefined) return <NotHere text={told} page={page}>{children}</NotHere>
  return (
    <div {...(page ? { 'data-held': true } : {})} className={`flex flex-col items-start gap-3 px-6 pb-6 ${page ? 'pt-20' : 'pt-6'}`}>
      {/* No answer at all is the guest's own connection, more often than not; React Query asks again once it is back. */}
      <p role="alert" className="text-base text-[#2A2A30]">{t(status === undefined ? 'guest.offline' : 'guest.failed')}</p>
      <button type="button" onClick={onRetry} className="h-11 rounded-full bg-white px-6 text-sm font-semibold">
        {t('guest.retry')}
      </button>
    </div>
  )
}

/** A link that leads nowhere: why, what to do about it (`children`), and the flats that are there. `page`: the
 *  whole page says so, under a language button that floats over it (data-held turns it solid). */
export function NotHere({ text, page = false, children }: { text: string; page?: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div {...(page ? { 'data-held': true } : {})} className={`flex flex-col items-start gap-3 px-6 pb-6 ${page ? 'pt-20' : 'pt-6'}`}>
      <p className="text-base text-[#2A2A30]">{text}</p>
      {children}
      <GuestLink href="/" className="flex h-12 items-center rounded-full bg-[#111114] px-6 text-base font-semibold text-white">
        {t('guestCatalog.findFlat')}
      </GuestLink>
    </div>
  )
}
