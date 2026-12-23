import { useTranslation } from 'react-i18next'
import { Package } from 'lucide-react'
import type { GuestServiceOffer } from '../../api/public'
import { toggleChoice } from '../../lib/guest-services'
import { money } from '../../lib/public-stay'
import { GuestPhoto } from './GuestPhoto'

/** The company's services in the booking sheet, picked with the nights: a row and one tick each.
 *  Only those that can be had for these nights; with none, nothing at all. */
export function BookServices({
  offers,
  chosen,
  onChoose,
  locale,
}: {
  offers: GuestServiceOffer[]
  chosen: string[]
  onChoose: (chosen: string[]) => void
  locale: string
}) {
  const { t } = useTranslation()
  if (offers.length === 0) return null
  // With one photo among them, a row without its own keeps the place: the names stay in one column.
  const photos = offers.some((s) => s.photo_url)
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-semibold">{t('guestBook.services')}</legend>
      {offers.map((s) => (
        <label key={s.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl py-1.5">
          {s.photo_url ? (
            <GuestPhoto src={s.photo_url} sizes="40px" alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
          ) : (
            photos && (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#F3F3F6] text-gray-300">
                <Package className="h-5 w-5" aria-hidden />
              </span>
            )
          )}
          <span className="min-w-0 flex-1">
            <span dir="auto" className="block text-[15px] leading-snug [overflow-wrap:anywhere]">{s.name}</span>
            {/* «5 000 ₸ за ночь · 15 000 ₸ за 3 ночи», «5 000 ₸ за раз»: a narrow phone wraps at the dot, not inside a price. */}
            <span className="block text-[13px] tabular-nums text-[#6B6B74]">
              <span className="whitespace-nowrap">
                {t(s.per_night ? 'guestBook.servicePerNight' : 'guestBook.serviceOnce', { price: money(s.price, locale) })}
              </span>
              {s.per_night && s.nights > 1 && (
                <>
                  {' · '}
                  <span className="whitespace-nowrap">{t('guestBook.serviceForStay', { count: s.nights, total: money(s.total, locale) })}</span>
                </>
              )}
            </span>
            {s.description && (
              <span dir="auto" className="mt-0.5 block whitespace-pre-line text-[13px] leading-snug text-[#2A2A30] [overflow-wrap:anywhere]">{s.description}</span>
            )}
          </span>
          <input
            type="checkbox"
            checked={chosen.includes(s.id)}
            onChange={() => onChoose(toggleChoice(chosen, s.id))}
            className="h-5 w-5 shrink-0 accent-[var(--accent)]"
          />
        </label>
      ))}
    </fieldset>
  )
}
