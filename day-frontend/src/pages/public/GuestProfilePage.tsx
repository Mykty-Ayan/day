import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Check, Lock } from 'lucide-react'
import { updateMe, type GuestMe } from '../../api/guest-app'
import { formatPhone } from '../../lib/phone'
import { type GuestLanguage } from '../../lib/public-stay'
import GuestCabinet from './GuestCabinet'
import { LANGUAGES, pickGuestLanguage } from './guest-language'
import { CARD, INPUT, MUTE } from './look'

const TITLE = 'font-guest-display px-5 pb-3.5 pt-1.5 text-[34px] font-bold leading-[1.05] tracking-[-0.035em]'

/** «Профиль»: the name, the number (shown only), the language and the news. The name saves when
 *  the field is left, the language and the news at once; a save that fails puts the old value back. */
export default function GuestProfilePage() {
  return <GuestCabinet>{(me) => <Profile me={me} />}</GuestCabinet>
}

function Profile({ me }: { me: GuestMe }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [name, setName] = useState(me.name)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState(false)
  const savedTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(savedTimer.current), [])

  const save = useMutation({
    mutationFn: updateMe,
    onMutate: () => setFailed(false),
    onSuccess: (updated) => client.setQueryData(['guest-me'], updated),
    onError: () => setFailed(true),
  })

  function saveName() {
    const next = name.trim()
    if (next === '' || next === me.name) return setName(me.name)
    setName(next)
    save.mutate(
      { name: next },
      {
        onSuccess: () => {
          setSaved(true)
          window.clearTimeout(savedTimer.current)
          savedTimer.current = window.setTimeout(() => setSaved(false), 2500)
        },
        onError: () => setName(me.name),
      },
    )
  }

  function saveLanguage(next: GuestLanguage) {
    const was = i18n.language as GuestLanguage
    if (next === was) return
    setFailed(false)
    // pickGuestLanguage is the one place that saves the language to the account.
    pickGuestLanguage(next)?.then(
      (updated) => client.setQueryData(['guest-me'], updated),
      () => {
        setFailed(true)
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
        <div className="flex flex-col gap-1.5">
          <label htmlFor="guest-name" className="flex items-baseline justify-between text-sm font-semibold">
            {t('guestMe.name')}
            {saved && (
              <span role="status" className="text-[13px] font-semibold text-[#17663A]">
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
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className={INPUT}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span id="guest-phone-label" className="text-sm font-semibold">{t('guestMe.phone')}</span>
          <div aria-labelledby="guest-phone-label" role="group" dir="ltr" className="flex h-[52px] items-center gap-2.5 rounded-[14px] border-[1.5px] border-[#E1E1E8] bg-[#F3F3F6] px-3.5 text-base text-[#2A2A30]">
            <Lock className="h-[18px] w-[18px] shrink-0" aria-hidden />
            {formatPhone(me.phone)}
          </div>
          <p className={`text-[13px] leading-snug ${MUTE}`}>{t('guestMe.phoneHint')}</p>
        </div>
      </section>
      <section className={`${CARD} px-5 py-3`}>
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
      </section>
      <section className={`${CARD} px-5 py-3`}>
        <div className="flex min-h-14 items-center justify-between gap-3.5">
          <span id="guest-news-label" className="min-w-0">
            <b className="block text-base leading-snug">{t('guestMe.news')}</b>
            <span className={`mt-0.5 block text-[13px] leading-snug ${MUTE}`}>{t('guestMe.newsHint')}</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={news}
            aria-labelledby="guest-news-label"
            onClick={() => save.mutate({ wants_news: !news })}
            className={`relative h-8 w-[52px] shrink-0 rounded-2xl transition-colors ${news ? 'bg-[#111114]' : 'bg-[#8F8F9B]'}`}
          >
            <span aria-hidden className={`absolute top-[3px] h-[26px] w-[26px] rounded-full bg-white shadow transition-[inset-inline-start] ${news ? 'start-[23px]' : 'start-[3px]'}`} />
          </button>
        </div>
      </section>
      {failed && (
        <p role="alert" className="mx-5 mt-2 text-sm text-[#AF283D]">
          {t('guestMe.saveFailed')}
        </p>
      )}
    </>
  )
}
