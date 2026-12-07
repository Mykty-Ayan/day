/**
 * "Who wrote on WhatsApp": the people who wrote to the company lately, as the
 * CRM reports them, then "Another number". The new booking's guest step and
 * "Whom to send to" pick the guest here instead of typing the phone.
 */

import { useTranslation } from 'react-i18next'
import type { RecentChat } from '../../api/recentChats'
import { formatPhone, phoneDigits } from '../../lib/phone'
import { tapFeedback } from '../../lib/telegram'
import { chatWhen } from './chats'

export default function ChatList({
  chats,
  phone,
  other,
  clip,
  locked,
  onPick,
  onOther,
}: {
  chats: RecentChat[]
  /** The number chosen so far: its chat shows picked. */
  phone: string
  /** "Another number" is open: no chat shows picked. */
  other: boolean
  /** Hold the list to about five rows, scrolled inside, so the fields below stay in view;
   *  to three and a half while a number is typed, as the phone field joins them. */
  clip?: boolean
  locked?: boolean
  onPick: (chat: RecentChat) => void
  onOther: () => void
}) {
  const { t, i18n } = useTranslation()
  const now = new Date()
  const digits = phoneDigits(phone)
  return (
    <>
      <p className="tg-hint mx-1 shrink-0 text-[13px] font-bold">{t('miniapp.chats.title')}</p>
      <div className={`tg-surface flex shrink-0 flex-col overflow-y-auto rounded-[14px] ${clip ? (other ? 'max-h-[260px]' : 'max-h-[344px]') : ''}`}>
        {chats.map((chat) => {
          const on = !other && phoneDigits(chat.phone) === digits
          const name = chat.name?.trim()
          return (
            <button
              key={chat.phone}
              type="button"
              aria-pressed={on}
              disabled={locked}
              onClick={() => {
                tapFeedback()
                onPick(chat)
              }}
              className={`tg-line flex shrink-0 items-center gap-3 border-b px-3.5 py-2.5 text-left ${on ? 'tg-soft' : ''}`}
            >
              <span
                aria-hidden="true"
                className={`flex h-10 w-10 flex-none items-center justify-center rounded-full text-[15px] font-bold ${
                  on ? 'tg-active' : 'tg-root'
                }`}
              >
                {name ? name.charAt(0).toUpperCase() : '#'}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-px leading-tight">
                <span className="flex items-baseline gap-1.5">
                  <span className="truncate text-[15px] font-bold">{name || formatPhone(chat.phone)}</span>
                  {chat.bookings_count > 0 && (
                    <span className="tg-good flex-none rounded-md px-1.5 text-[11px] font-bold">
                      {t('miniapp.newBooking.bookings', { count: chat.bookings_count })}
                    </span>
                  )}
                </span>
                <span className="tg-hint text-[13px]">{name ? formatPhone(chat.phone) : t('miniapp.chats.noName')}</span>
                {chat.last_message && (
                  <span className="truncate text-[13px] opacity-80">
                    {t('miniapp.chats.quote', { text: chat.last_message })}
                  </span>
                )}
              </span>
              <span className="tg-hint flex-none self-start text-xs">
                {chatWhen(chat.last_message_at, now, i18n.language, t('miniapp.chats.yesterday'))}
              </span>
            </button>
          )
        })}
        <button
          type="button"
          aria-pressed={other}
          disabled={locked}
          onClick={() => {
            tapFeedback()
            onOther()
          }}
          className="tg-accent-text h-12 shrink-0 px-3.5 text-left text-[15px] font-semibold"
        >
          {t('miniapp.chats.other')}
        </button>
      </div>
    </>
  )
}
