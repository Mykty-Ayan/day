/**
 * "Options for a guest", as the mockup draws it: whom to send to, the nights on
 * a month, the flats to offer (free ones ticked, taken ones greyed), then a
 * personal link (`/o/<code>`, `POST /offers`) to copy into the guest's WhatsApp
 * chat. Day sends nothing itself: the operator pastes the link (owner, 6 Dec).
 *
 * "Whom to send to" lists the WhatsApp chats once the CRM sends them; until
 * then it asks for the number and the name.
 */

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getAvailability } from '../../api/miniapp'
import { createOffer } from '../../api/offers'
import { listRecentChats } from '../../api/recentChats'
import { copyText, resultFeedback, tapFeedback } from '../../lib/telegram'
import { formatPhone, phoneDigits, phoneE164, typedPhone } from '../../lib/phone'
import type { Stay } from './calendar'
import ChatList from './ChatList'
import { chatFor } from './chats'
import { errorText } from './errors'
import { addDays, formatDayShort, formatMoney, toISODate } from './format'
import { DoneView, Page } from './miniapp-ui'
import MonthCalendar from './MonthCalendar'
import { flatRows } from './new-booking'
import { nightsBetween } from './sell'

/** Whom the link is for; `last` is their last message when they were picked from the chats. */
type Recipient = { phone: string; name: string; last?: string | null }

// The party the link is made for: the guest picks the number on its page.
const GUESTS = 1
// One link holds at most this many flats, as the server allows.
const MOST_FLATS = 10

export default function OfferScreen({ today, onBack, onHome }: { today: Date; onBack: () => void; onHome: () => void }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [stay, setStay] = useState<Stay>(() => ({ from: toISODate(today), to: toISODate(addDays(today, 1)) }))
  const [unticked, setUnticked] = useState<string[]>([])
  const [to, setTo] = useState<Recipient | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState('')
  const [made, setMade] = useState<{ url: string; text: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)

  const listed = useQuery({
    queryKey: ['miniapp', 'offer', stay.from, stay.to],
    queryFn: () => getAvailability(stay.from, stay.to!, { rentalMode: 'daily', withBusy: true }),
    enabled: Boolean(stay.to),
  })
  const rows = listed.data ? flatRows(listed.data.items, listed.data.busy ?? []) : []
  const picked = listed.data
    ? listed.data.items.filter((flat) => flat.total_price !== null && !unticked.includes(flat.property_id))
    : []

  const day = (iso: string) => formatDayShort(`${iso}T12:00:00`, lang)
  const nights = stay.to ? nightsBetween(new Date(`${stay.from}T12:00:00`), new Date(`${stay.to}T12:00:00`)) : 0
  const nightsText = t('miniapp.newBooking.nights', { count: nights })
  const money = (value: number) => `${formatMoney(value, lang)} ₸`

  const create = useMutation({
    mutationFn: (recipient: Recipient) =>
      createOffer({
        guest_name: recipient.name.trim(),
        guest_phone: phoneE164(recipient.phone),
        check_in: stay.from,
        check_out: stay.to!,
        guests: GUESTS,
        property_ids: picked.map((flat) => flat.property_id),
      }),
    onSuccess: (offer, recipient) => {
      resultFeedback('success')
      setMade({
        url: offer.url,
        text: [
          `${recipient.name.trim()}, ${formatPhone(recipient.phone)}`,
          offer.url.replace(/^https?:\/\//, ''),
          t('miniapp.offer.doneLine', { nights: nightsText, objects: t('miniapp.offer.objects', { count: picked.length }) }),
        ].join('\n'),
      })
    },
    onError: (failure) => {
      resultFeedback('error')
      setError(errorText(failure, t('miniapp.loadFailed'), t))
    },
  })

  if (made && copied) {
    return (
      <DoneView
        title={t('miniapp.offer.copied')}
        text={t('miniapp.offer.copiedText')}
        actions={[{ label: t('miniapp.flow.toHome'), onClick: onHome, primary: true }]}
        onBack={onHome}
      />
    )
  }
  if (made) {
    return (
      <DoneView
        title={t('miniapp.offer.done')}
        text={made.text}
        error={copyFailed ? t('miniapp.offer.copyFailed') : undefined}
        actions={[
          {
            label: t('miniapp.offer.copyLink'),
            primary: true,
            // Copied on the tap itself: Telegram on iOS refuses a clipboard write after an await.
            onClick: () => {
              void copyText(made.url).then((ok) => {
                resultFeedback(ok ? 'success' : 'error')
                setCopied(ok)
                setCopyFailed(!ok)
              })
            },
          },
          { label: t('miniapp.flow.toHome'), onClick: onHome },
        ]}
        onBack={onHome}
      />
    )
  }

  if (choosing) {
    return (
      <OfferTo
        initial={to}
        onBack={() => setChoosing(false)}
        onDone={(recipient) => {
          setTo(recipient)
          setChoosing(false)
        }}
      />
    )
  }

  return (
    <Page
      title={t('miniapp.offer.title')}
      onBack={onBack}
      main={
        to
          ? {
              label: t('miniapp.offer.create'),
              onClick: () => {
                setError('')
                create.mutate(to)
              },
              disabled: !stay.to || picked.length === 0 || picked.length > MOST_FLATS || create.isPending,
            }
          : { label: t('miniapp.offer.pickTo'), onClick: () => setChoosing(true) }
      }
    >
      <p className="tg-hint mx-1 shrink-0 text-[13px] font-bold">{t('miniapp.offer.to')}</p>
      <button
        type="button"
        aria-label={to ? t('miniapp.offer.changeTo') : t('miniapp.offer.pickTo')}
        onClick={() => {
          tapFeedback()
          setChoosing(true)
        }}
        className="tg-surface flex min-h-[60px] shrink-0 items-center gap-3 rounded-[14px] px-3.5 py-2.5 text-left"
      >
        <span
          aria-hidden="true"
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[15px] font-bold ${
            to ? 'tg-active' : 'tg-soft tg-accent-text'
          }`}
        >
          {to ? to.name.trim().charAt(0).toUpperCase() : '+'}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`truncate text-[15px] font-bold ${to ? '' : 'tg-accent-text'}`}>
            {to ? to.name.trim() : t('miniapp.offer.pickChat')}
          </span>
          <span className="tg-hint truncate text-[13px]">
            {to
              ? to.last
                ? t('miniapp.chats.quote', { text: to.last })
                : formatPhone(to.phone)
              : t('miniapp.offer.pickChatSub')}
          </span>
        </span>
        <span aria-hidden="true" className="tg-accent-text shrink-0 text-xl">
          ›
        </span>
      </button>

      <MonthCalendar
        stay={stay}
        today={today}
        hint={
          stay.to
            ? { text: t('miniapp.newBooking.whenNights', { from: day(stay.from), to: day(stay.to), nights: nightsText }) }
            : { text: t('miniapp.calendar.pickOut'), accent: true }
        }
        onChange={(next) => {
          setError('')
          setStay(next)
        }}
      />

      <p className="tg-hint mx-1 mt-1 shrink-0 text-[13px] font-bold">{t('miniapp.offer.what')}</p>
      {listed.isLoading && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
      {listed.isError && <p className="text-sm">{t('miniapp.loadFailed')}</p>}
      {rows.map((row) => {
        const label = (
          <span className="min-w-0 flex-1 text-[15px]">
            <b>{row.flat.internal_name}</b> · {row.flat.name}
          </span>
        )
        if (!row.free) {
          return (
            <div key={row.id} className="tg-hint-fill tg-hint flex shrink-0 items-center gap-3 rounded-[14px] px-3.5 py-2.5 text-sm">
              {label}
              <span>{t('miniapp.offer.busy')}</span>
            </div>
          )
        }
        const priced = row.flat.total_price !== null
        const on = priced && !unticked.includes(row.id)
        return (
          <button
            key={row.id}
            type="button"
            role="checkbox"
            aria-checked={on}
            disabled={!priced || create.isPending}
            onClick={() => {
              tapFeedback()
              setUnticked((current) => (on ? [...current, row.id] : current.filter((id) => id !== row.id)))
            }}
            className="tg-surface flex shrink-0 items-center gap-3 rounded-[14px] px-3.5 py-2.5 text-left disabled:opacity-60"
          >
            <span
              aria-hidden="true"
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] border-2 ${
                on ? 'tg-active border-transparent' : 'tg-line'
              }`}
            >
              {on && <Check className="h-4 w-4" />}
            </span>
            {label}
            <span className="shrink-0 whitespace-nowrap text-sm font-bold">
              {priced ? money(row.flat.total_price!) : t('miniapp.noPrice')}
            </span>
          </button>
        )
      })}
      {listed.data && rows.length === 0 && <p className="text-sm">{t('miniapp.offer.nothingFree')}</p>}
      {listed.data && rows.length > 0 && (
        <p className="tg-hint mx-1 shrink-0 text-[13px]">
          {picked.length === 0
            ? t('miniapp.offer.pickOne')
            : picked.length > MOST_FLATS
              ? t('miniapp.offer.tooMany', { count: MOST_FLATS })
              : t('miniapp.offer.pageHint')}
        </p>
      )}
      {error && (
        <p role="alert" className="tg-bad tg-bad-text shrink-0 rounded-[14px] px-3.5 py-3 text-sm">
          {error}
        </p>
      )}
    </Page>
  )
}

/**
 * "Whom to send to": a chat from who wrote on WhatsApp, or another number. A
 * chat with a name is the whole answer; a number alone also needs the name the
 * link's page greets the guest by.
 */
function OfferTo({
  initial,
  onBack,
  onDone,
}: {
  initial: Recipient | null
  onBack: () => void
  onDone: (recipient: Recipient) => void
}) {
  const { t } = useTranslation()
  // Without chats (none yet, or the list did not load) the number is typed.
  const listed = useQuery({ queryKey: ['miniapp', 'recent-chats'], queryFn: () => listRecentChats(), staleTime: 30_000 })
  const chats = listed.data ?? []
  const [phone, setPhone] = useState(initial?.phone ?? '')
  const [name, setName] = useState(initial?.name ?? '')
  const [other, setOther] = useState(false)
  const chat = chatFor(chats, phone)
  const typing = !listed.isPending && (chats.length === 0 || other || (phone.trim() !== '' && !chat))
  const enough = phoneDigits(phone).length >= 11
  const askName = enough && (typing || !chat?.name?.trim())
  const label = 'tg-hint text-[13px] font-bold'
  const input = 'tg-surface tg-line h-12 rounded-xl border px-3.5 text-[17px] outline-none'

  return (
    <Page
      title={t('miniapp.offer.toTitle')}
      onBack={onBack}
      main={
        typing || askName
          ? {
              label: t('miniapp.offer.toDone'),
              onClick: () => onDone({ phone, name: name.trim(), last: typing ? null : chat?.last_message }),
              disabled: !enough || name.trim() === '',
            }
          : undefined
      }
    >
      {chats.length > 0 && (
        <ChatList
          chats={chats}
          phone={phone}
          other={typing}
          onPick={(picked) => {
            const named = picked.name?.trim() ?? ''
            setOther(false)
            setPhone(formatPhone(picked.phone))
            setName(named)
            if (named) onDone({ phone: formatPhone(picked.phone), name: named, last: picked.last_message })
          }}
          onOther={() => {
            setOther(true)
            setPhone('')
            setName('')
          }}
        />
      )}
      {typing && (
        <label className="flex shrink-0 flex-col gap-1.5">
          <span className={label}>{t('miniapp.offer.guestPhone')}</span>
          <input
            type="tel"
            inputMode="tel"
            value={phone}
            placeholder="+7 ___ ___ __ __"
            onChange={(event) => setPhone(typedPhone(event))}
            onBlur={() => setPhone(formatPhone(phone))}
            className={input}
          />
        </label>
      )}
      {askName && (
        <label className="flex shrink-0 flex-col gap-1.5">
          <span className={label}>{t('miniapp.offer.guestName')}</span>
          <input value={name} placeholder={t('miniapp.offer.guestName')} onChange={(event) => setName(event.target.value)} className={input} />
        </label>
      )}
      <p className="tg-hint mx-1 shrink-0 text-[13px]">{t('miniapp.offer.toHint')}</p>
    </Page>
  )
}
