import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Check, Clock, Copy, Share2 } from 'lucide-react'
import { getReferral, type GuestReferral } from '../../api/guest-app'
import { REWARD_CAP, burnDate, friendsCard, shareInvite, type Pip } from '../../lib/referral'
import { money, retryNetwork } from '../../lib/public-stay'
import { copyText, isInsideTelegram, openTelegramChat } from '../../lib/telegram'
import GuestCabinet from './GuestCabinet'
import { LoadFailed } from './GuestFrame'
import { CARD, MUTE } from './look'

const TITLE = 'font-guest-display px-5 pb-3.5 pt-1.5 text-[34px] font-bold leading-[1.05] tracking-[-0.035em]'
const PIP = 'flex h-11 w-11 items-center justify-center rounded-full border-2 text-sm font-bold'

/** «Друзьям»: the guest's code and link, how far the discounts for friends have come, and the four rules. The
 *  numbers are the server's (GET /guest-app/referral); nothing here counts a discount. */
export default function GuestFriendsPage() {
  return <GuestCabinet>{(_me, locale) => <Friends locale={locale} />}</GuestCabinet>
}

function Friends({ locale }: { locale: string }) {
  const { t } = useTranslation()
  // A booking that spends a discount reads it again (StayBooking).
  const referral = useQuery({ queryKey: ['guest-referral'], queryFn: getReferral, retry: retryNetwork })
  const heading = <h1 className={TITLE}>{t('guestMe.friends')}</h1>
  if (referral.isPending) {
    return (
      <>
        {heading}
        <p className={`px-5 text-sm ${MUTE}`}>{t('guest.loading')}</p>
      </>
    )
  }
  if (!referral.data) {
    return (
      <>
        {heading}
        <LoadFailed error={referral.error} onRetry={() => void referral.refetch()} gone={{}} />
      </>
    )
  }
  return (
    <>
      {heading}
      <p className={`px-5 pb-2 text-base leading-normal ${MUTE}`}>{t('guestMe.friendsLead')}</p>
      <CodeCard referral={referral.data} locale={locale} />
      <ProgressCard referral={referral.data} locale={locale} />
      <section className={CARD}>
        <h2 className="font-guest-display text-xl font-bold leading-tight tracking-[-0.02em]">{t('guestMe.friendsRules')}</h2>
        <ol className="mt-3 flex flex-col gap-3.5">
          {[1, 2, 3, 4].map((n) => (
            <li key={n} className="flex gap-3 text-[15px] leading-snug">
              <b className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6] text-sm">{n}</b>
              <span>{t(`guestMe.friendsRule${n}`, { max: money(REWARD_CAP, locale) })}</span>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}

function CodeCard({ referral, locale }: { referral: GuestReferral; locale: string }) {
  const { t } = useTranslation()
  // What the last tap did, in words: nothing opens when the text was copied, so the guest is told.
  const [said, setSaid] = useState<{ key: string; bad: boolean } | null>(null)

  async function share() {
    const text = t('guestMe.friendsShareText', { max: money(REWARD_CAP, locale) })
    const done = await shareInvite(referral.link, text, {
      inTelegram: isInsideTelegram(),
      openTelegramLink: openTelegramChat,
      share: typeof navigator.share === 'function' ? (data) => navigator.share(data) : undefined,
      copy: copyText,
    })
    setSaid(done === 'copied' ? { key: 'friendsLinkCopied', bad: false } : done === 'failed' ? { key: 'friendsCopyFailed', bad: true } : null)
  }

  async function copyCode() {
    setSaid((await copyText(referral.code)) ? { key: 'friendsCodeCopied', bad: false } : { key: 'friendsCopyFailed', bad: true })
  }

  // The link as the guest reads it: no scheme.
  const shown = referral.link.replace(/^https?:\/\//, '')
  return (
    <section className={CARD}>
      <p className={`text-[13px] leading-snug ${MUTE}`}>{t('guestMe.friendsCode')}</p>
      <p dir="ltr" className="my-1.5 mb-4 select-all text-[38px] font-bold tracking-[.12em] [font-variant-numeric:tabular-nums]">
        {referral.code}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void share()}
          className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-full bg-[#111114] px-[22px] text-base font-semibold text-white"
        >
          <Share2 className="h-[18px] w-[18px]" aria-hidden />
          {t('guestMe.friendsShare')}
        </button>
        <button
          type="button"
          onClick={() => void copyCode()}
          aria-label={t('guestMe.friendsCopyCode')}
          className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-[#F3F3F6] text-[#111114]"
        >
          <Copy className="h-[18px] w-[18px]" aria-hidden />
        </button>
      </div>
      {said && (
        <p role={said.bad ? 'alert' : 'status'} className={`mt-2 text-sm ${said.bad ? 'text-[#AF283D]' : 'text-[#17663A]'}`}>
          {t(`guestMe.${said.key}`)}
        </p>
      )}
      <p className={`mt-3.5 text-[13px] leading-snug ${MUTE}`}>{t('guestMe.friendsLink')}</p>
      <p dir="ltr" className="mt-0.5 select-all break-all text-sm">{shown}</p>
    </section>
  )
}

function ProgressCard({ referral, locale }: { referral: GuestReferral; locale: string }) {
  const { t } = useTranslation()
  const card = friendsCard(referral)
  return (
    <section className={CARD} data-testid="friends-card">
      <div className="mb-3.5 mt-0.5 flex gap-2.5" aria-hidden>
        {card.pips.map((pip, n) => (
          <PipView key={n} pip={pip} />
        ))}
      </div>
      <h2 className="font-guest-display text-xl font-bold leading-tight tracking-[-0.02em]">
        {t(`guestMe.${card.title.key}`, card.title.params)}
      </h2>
      {card.notes.map((note) => (
        <p key={note.key} className={`mt-2 ${MUTE}`}>
          {t(`guestMe.${note.key}`, note.params)}
        </p>
      ))}
      {card.limit && (
        <p role="note" className="mt-3 rounded-2xl bg-[#FFF3DC] px-3.5 py-3 text-sm leading-snug text-[#8A5A00]">
          {t('guestMe.friendsLimit')}
        </p>
      )}
      {card.until && (
        <p className="mt-3.5 flex items-center gap-2 border-t border-[#EDEDF2] pt-3.5 text-sm text-[#2A2A30]">
          <Clock className="h-[18px] w-[18px] shrink-0" aria-hidden />
          {t(`guestMe.${card.until.key}`, { date: burnDate(card.until.date, locale) })}
        </p>
      )}
    </section>
  )
}

function PipView({ pip }: { pip: Pip }) {
  if (pip.kind === 'on') {
    return (
      <span className={`${PIP} border-[#111114] bg-[#111114] text-white`}>
        <Check className="h-5 w-5" />
      </span>
    )
  }
  if (pip.kind === 'more') return <span className={`${PIP} border-[#111114] bg-white text-[#111114]`}>{pip.label}</span>
  if (pip.kind === 'next') return <span className={`${PIP} border-dashed border-[#A9A9B3] text-xs text-[#6B6B74]`}>{pip.label}</span>
  return <span className={`${PIP} border-dashed border-[#A9A9B3]`} />
}
