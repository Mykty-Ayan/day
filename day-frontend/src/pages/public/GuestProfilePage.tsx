import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { Check, Lock, Send } from 'lucide-react'
import { updateMe, type GuestMe } from '../../api/guest-app'
import { formatPhone } from '../../lib/phone'
import { type GuestLanguage } from '../../lib/public-stay'
import GuestCabinet from './GuestCabinet'
import { useBotLink } from './guest-app-hooks'
import { LANGUAGES, pickGuestLanguage } from './guest-language'
import { CARD, INPUT, MUTE } from './look'

const TITLE = 'font-guest-display px-6 pb-4 pt-2 text-[32px] font-bold leading-[1.05] tracking-[-0.035em]'

/** «Профиль»: the name, the number (shown only), the language and the news. The name saves when
 *  the field is left, the language and the news at once; a save that fails turns those two back, and a
 *  typed name stays to be sent again. */
export default function GuestProfilePage() {
  return <GuestCabinet>{(me) => <Profile me={me} />}</GuestCabinet>
}

function Profile({ me }: { me: GuestMe }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [name, setName] = useState(me.name)
  // Said by the control whose save did not go through.
  const [failed, setFailed] = useState<'language' | 'news' | null>(null)
  // Said under the name itself: it was emptied, or its save did not go through.
  const [nameTrouble, setNameTrouble] = useState<'empty' | 'failed' | null>(null)
  const chat = useBotLink()
  const [saved, setSaved] = useState(false)
  const savedTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(savedTimer.current), [])

  const save = useMutation({
    mutationFn: updateMe,
    onMutate: () => setFailed(null),
    onSuccess: (updated) => client.setQueryData(['guest-me'], updated),
    // A name's own failure stands under the name.
    onError: (_error, change) => setFailed('name' in change ? null : 'news'),
  })

  function saveName() {
    const next = name.trim()
    if (next === '') return setNameTrouble('empty')
    setNameTrouble(null)
    setName(next)
    if (next === me.name) return
    save.mutate(
      { name: next },
      {
        onSuccess: () => {
          setSaved(true)
          window.clearTimeout(savedTimer.current)
          savedTimer.current = window.setTimeout(() => setSaved(false), 2500)
        },
        // What was typed stays: one more tap sends it again.
        onError: () => setNameTrouble('failed'),
      },
    )
  }

  function saveLanguage(next: GuestLanguage) {
    const was = i18n.language as GuestLanguage
    if (next === was) return
    setFailed(null)
    // pickGuestLanguage is the one place that saves the language to the account.
    pickGuestLanguage(next)?.then(
      (updated) => client.setQueryData(['guest-me'], updated),
      () => {
        setFailed('language')
        pickGuestLanguage(was, false)
      },
    )
  }

  // The switch shows the tap at once; if the save fails the stored value is shown again.
  const asked = save.variables?.wants_news
  const news = save.isPending && typeof asked === 'boolean' ? asked : (me.wants_news ?? false)

  return (
    <>
      <h1 className={TITLE}>{t('guestMe.profile')}</h1>
      <section className={`${CARD} flex flex-col gap-4`}>
        <div className="flex flex-col gap-2">
          <label htmlFor="guest-name" className="flex items-baseline justify-between text-sm font-semibold">
            {t('guestMe.name')}
            {saved && (
              <span role="status" className="text-sm font-semibold text-[#17663A]">
                {t('guestMe.saved')}
              </span>
            )}
          </label>
          <input
            id="guest-name"
            dir="auto"
            value={name}
            maxLength={255}
            autoComplete="name"
            enterKeyHint="done"
            onChange={(e) => {
              setName(e.target.value)
              setNameTrouble(null)
            }}
            aria-invalid={nameTrouble !== null}
            aria-describedby={nameTrouble ? 'guest-name-trouble' : undefined}
            onBlur={saveName}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className={INPUT}
          />
          {nameTrouble && (
            <div id="guest-name-trouble" role="alert" className="text-sm text-[#AF283D]">
              <p>{t(nameTrouble === 'empty' ? 'guestMe.nameNeeded' : 'guestMe.saveFailed')}</p>
              {nameTrouble === 'failed' && (
                <button type="button" onClick={saveName} className="h-11 font-semibold underline underline-offset-4">
                  {t('guest.retry')}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <span id="guest-phone-label" className="text-sm font-semibold">{t('guestMe.phone')}</span>
          <div aria-labelledby="guest-phone-label" role="group" dir="ltr" className="flex h-12 items-center gap-3 rounded-xl border-[1.5px] border-[#E1E1E8] bg-[#F3F3F6] px-4 text-base text-[#2A2A30]">
            <Lock className="h-5 w-5 shrink-0" aria-hidden />
            {formatPhone(me.phone)}
          </div>
          <p className={`text-sm leading-snug ${MUTE}`}>{t('guestMe.phoneHint')}</p>
          {chat && (
            <a href={chat} className="flex h-12 items-center justify-center gap-2 rounded-full bg-[#F3F3F6] text-base font-semibold">
              <Send className="h-5 w-5" aria-hidden />
              {t('guestMe.openChat')}
            </a>
          )}
        </div>
      </section>
      <section className={`${CARD} px-6 py-3`}>
        <div role="radiogroup" aria-label={t('guestMe.language')}>
          <p className="pb-1 pt-2 text-sm font-semibold">{t('guestMe.language')}</p>
          {LANGUAGES.filter((l) => ['ru', 'kz', 'en'].includes(l.code)).map((l) => (
            <button
              key={l.code}
              type="button"
              role="radio"
              aria-checked={l.code === i18n.language}
              onClick={() => saveLanguage(l.code)}
              className="flex min-h-14 w-full items-center justify-between border-t border-[#EDEDF2] px-1 text-start text-base font-medium first-of-type:border-t-0"
            >
              {l.name}
              {l.code === i18n.language && <Check className="h-5 w-5" aria-hidden />}
            </button>
          ))}
        </div>
        {failed === 'language' && <p role="alert" className="pb-2 text-sm text-[#AF283D]">{t('guestMe.saveFailed')}</p>}
      </section>
      <section className={`${CARD} px-6 py-3`}>
        <div className="flex min-h-14 items-center justify-between gap-4">
          <span id="guest-news-label" className="min-w-0">
            <b className="block text-base leading-snug">{t('guestMe.news')}</b>
            <span className={`mt-1 block text-sm leading-snug ${MUTE}`}>{t('guestMe.newsHint')}</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={news}
            aria-labelledby="guest-news-label"
            onClick={() => save.mutate({ wants_news: !news })}
            className={`relative h-8 w-12 shrink-0 rounded-full transition-colors ${news ? 'bg-[#111114]' : 'bg-[#8F8F9B]'}`}
          >
            <span aria-hidden className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-[inset-inline-start] ${news ? 'start-5' : 'start-1'}`} />
          </button>
        </div>
        {failed === 'news' && <p role="alert" className="pb-2 text-sm text-[#AF283D]">{t('guestMe.saveFailed')}</p>}
      </section>
      <section className={`${CARD} flex flex-col gap-2`}>
        <h2 className="text-base font-bold">{t('guestMe.help')}</h2>
        <p className={`text-sm leading-snug ${MUTE}`}>{t('guestMe.helpText')}</p>
        <Link to="/me" className="flex h-11 items-center self-start text-base font-semibold underline underline-offset-4">
          {t('guestMe.helpOpen')}
        </Link>
      </section>
    </>
  )
}
