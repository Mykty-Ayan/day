import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useTranslation } from 'react-i18next'
import { Check, Gift, Package, X } from 'lucide-react'
import { placeGuestOrder, type GuestBilling, type GuestPanel, type GuestServiceOffer, type PlacedOrder } from '../../api/public'
import { chosenOffers, offersTotal, serviceRefusal, toggleChoice } from '../../lib/guest-services'
import { money } from '../../lib/public-stay'
import { GuestPhoto } from './GuestPhoto'
import { OrderBar, OrderPlaced, OrderSheet, PayChoice } from './GuestOrderParts'

/** The company's services on the guest's page: decorating the flat, a projector. Each is
 *  picked once, for the stay; the order goes as the minibar's, through the same bar and
 *  sheet. While the minibar's cart holds goods (`blocked`) nothing is picked, and says why. */
export function GuestServices({
  code,
  services,
  minibar,
  locale,
  blocked = false,
  onCart,
}: {
  code: string
  services: GuestServiceOffer[]
  /** The ways to pay are the minibar's; before the stay there are none, and the server takes the company's first. */
  minibar?: GuestPanel['minibar']
  locale: string
  blocked?: boolean
  onCart?: (filled: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const ways: GuestBilling[] = minibar?.billings ?? []
  const [way, setWay] = useState<GuestBilling | null>(null)
  const billing = way && ways.includes(way) ? way : ways[0]
  const [chosen, setChosen] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [placed, setPlaced] = useState<PlacedOrder | null>(null)
  // A service the server turned down: which and why, said until the guest sends again.
  const [refused, setRefused] = useState<string | null>(null)
  const picked = chosenOffers(services, chosen)
  useEffect(() => {
    onCart?.(picked.length > 0)
    return () => onCart?.(false)
  }, [picked.length, onCart])
  // Off the choice; the sheet closes once nothing is left in it.
  function drop(id: string) {
    const rest = chosen.filter((x) => x !== id)
    setChosen(rest)
    if (chosenOffers(services, rest).length === 0) setOpen(false)
  }

  const order = useMutation({
    mutationFn: () =>
      placeGuestOrder(
        code,
        picked.map((offer) => ({ product_id: offer.id, quantity: 1 })),
        note.trim() || null,
        (['ru', 'kz', 'en'] as const).find((l) => l === i18n.language) ?? 'ru',
        billing,
      ),
    onMutate: () => setRefused(null),
    onSuccess: (done) => {
      setPlaced(done)
      setChosen([])
      setNote('')
      setOpen(false)
      // The service turns to «ordered» and the order joins the list.
      void queryClient.invalidateQueries({ queryKey: ['guest-panel', code] })
      if (done.whatsapp_url) window.location.assign(done.whatsapp_url)
    },
    onError: (error) => {
      const refusal = serviceRefusal(error)
      if (refusal) {
        // Off the choice; the rest and the note are kept.
        const name = services.find((s) => s.id === refusal.productId)?.name ?? ''
        setRefused(t(`guestPanel.services.refused.${refusal.reason}`, { name }))
        drop(refusal.productId)
      }
      void queryClient.invalidateQueries({ queryKey: ['guest-panel', code] })
    },
  })
  const status = isAxiosError(order.error) ? order.error.response?.status : undefined
  const failure =
    !order.isError || refused
      ? null
      : t(status === 409 ? 'guestPanel.services.closed' : status === 429 ? 'guestPanel.minibar.tooMany' : 'guestPanel.minibar.failed')

  // «5 000 ₸ за раз», «5 000 ₸ за ночь»; and by the night for more than one, the whole: «15 000 ₸ за 3 ночи».
  const priceLine = (s: GuestServiceOffer) =>
    t(s.per_night ? 'guestPanel.services.perNight' : 'guestPanel.services.once', { price: money(s.price, locale) })
  const stayLine = (s: GuestServiceOffer) =>
    s.per_night && s.nights > 1 ? t('guestPanel.services.forStay', { count: s.nights, total: money(s.total, locale) }) : null

  return (
    <section aria-label={t('guestPanel.services.title')} className="rounded-[28px] bg-white p-5">
      <h2 className="flex items-center gap-2.5 text-[17px] font-semibold text-[#111114]">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
          <Gift className="h-4 w-4" aria-hidden />
        </span>
        {t('guestPanel.services.title')}
      </h2>
      {placed && <OrderPlaced placed={placed} />}
      {refused && !open && <p role="alert" className="mt-3 text-sm text-[#8A5A00]">{refused}</p>}
      {blocked && <p className="mt-2 text-[13px] text-[#6B6B74]">{t('guestPanel.services.blocked')}</p>}
      <div className="mt-4 grid gap-3 @2xl/guest:grid-cols-2">
        {services.map((s) => {
          const on = chosen.includes(s.id) && s.available
          // Taken or too late: the card stays, dimmed, with why. Ordered by this booking: said plainly.
          const out = !s.available && s.reason !== 'ordered'
          return (
            <article key={s.id} aria-label={s.name} data-testid="service" className="flex flex-col gap-3 rounded-2xl bg-[#F3F3F6] p-3">
              <div className={`flex gap-3 ${out ? 'opacity-55' : ''}`}>
                {s.photo_url ? (
                  <GuestPhoto src={s.photo_url} sizes="80px" alt="" loading="lazy" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
                ) : (
                  <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-white text-gray-300">
                    <Package className="h-7 w-7" aria-hidden />
                  </span>
                )}
                <div className="min-w-0">
                  <h3 dir="auto" className="text-[15px] font-semibold leading-snug text-[#111114] [overflow-wrap:anywhere]">{s.name}</h3>
                  <p className="mt-1 text-[15px] font-semibold tabular-nums">{priceLine(s)}</p>
                  {stayLine(s) && <p className="text-[13px] text-[#5C5C66]">{stayLine(s)}</p>}
                </div>
              </div>
              {s.description && (
                <p dir="auto" className={`whitespace-pre-line text-[14px] leading-relaxed text-[#2A2A30] ${out ? 'opacity-55' : ''}`}>{s.description}</p>
              )}
              {s.available ? (
                <button
                  type="button"
                  aria-pressed={on}
                  disabled={blocked && !on}
                  onClick={() => setChosen((c) => toggleChoice(c, s.id))}
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-full text-[15px] font-semibold disabled:opacity-40 ${
                    on ? 'border-2 border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--accent)] text-[var(--on-accent)]'
                  }`}
                >
                  {on && <Check className="h-4 w-4" aria-hidden />}
                  {t(on ? 'guestPanel.services.chosen' : 'guestPanel.services.choose')}
                </button>
              ) : s.reason === 'ordered' ? (
                <p className="flex items-center gap-1.5 text-[14px] font-semibold text-[#157A3A]">
                  <Check className="h-4 w-4 shrink-0" aria-hidden />
                  {t('guestPanel.services.ordered')}
                </p>
              ) : (
                <p className="text-[14px] font-semibold text-[#5C5C66]">{t(s.reason === 'taken' ? 'guestPanel.services.taken' : 'guestPanel.services.tooLate')}</p>
              )}
            </article>
          )
        })}
      </div>

      {picked.length > 0 && (
        <OrderBar label={t('guestPanel.services.picked', { qty: picked.length })} total={offersTotal(picked)} locale={locale} onOpen={() => setOpen(true)} />
      )}

      {open && (
        <OrderSheet
          onClose={() => setOpen(false)}
          total={offersTotal(picked)}
          locale={locale}
          note={note}
          onNote={setNote}
          noteHint={t('guestPanel.services.noteHint')}
          payment={<PayChoice ways={ways} billing={billing} onChoose={setWay} service />}
          notice={(refused || failure) && <p role="alert" className="text-sm text-[#8A5A00]">{refused ?? failure}</p>}
          onSend={() => order.mutate()}
          disabled={order.isPending || picked.length === 0}
        >
          {picked.map((s) => (
            <div key={s.id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate">{s.name}</span>
                <span className="block text-[13px] text-[#6B6B74]">{priceLine(s)}</span>
              </span>
              <span className="shrink-0 text-end font-semibold tabular-nums">{money(s.total, locale)}</span>
              <button
                type="button"
                onClick={() => drop(s.id)}
                aria-label={t('guestPanel.minibar.less', { name: s.name })}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          ))}
        </OrderSheet>
      )}
    </section>
  )
}
