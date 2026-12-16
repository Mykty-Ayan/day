import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useTranslation } from 'react-i18next'
import { Minus, Package, Plus, ShoppingBag } from 'lucide-react'
import { placeGuestOrder, type GuestBilling, type GuestPanel, type MenuItem, type PlacedOrder } from '../../api/public'
import { byCategory, cartCount, cartLines, cartTotal, changeCart, type Cart } from '../../lib/minibar-cart'
import { money } from '../../lib/public-stay'
import { GuestPhoto } from './GuestPhoto'
import { OrderBar, OrderPlaced, OrderSheet, PayChoice } from './GuestOrderParts'

/** The minibar on the guest's page: the menu by category, a cart, and the order,
 *  paid one of the ways the company takes. The order is written in Day, then the
 *  host's WhatsApp opens with its text. An order holds goods or services: while the
 *  guest has services picked (`blocked`) nothing goes in the cart, and says why. */
export function GuestMinibar({
  code,
  menu,
  minibar,
  locale,
  blocked = false,
  onCart,
}: {
  code: string
  menu: NonNullable<GuestPanel['menu']>
  minibar?: GuestPanel['minibar']
  locale: string
  blocked?: boolean
  /** Told whether the cart holds anything. */
  onCart?: (filled: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const ways: GuestBilling[] = minibar?.billings?.length ? minibar.billings : ['invoice']
  const [chosen, setChosen] = useState<GuestBilling | null>(null)
  const billing = chosen && ways.includes(chosen) ? chosen : ways[0]
  const hours = minibar?.opens && minibar?.closes ? { opens: minibar.opens.slice(0, 5), closes: minibar.closes.slice(0, 5) } : null
  const closedNow = minibar?.open_now === false
  const [cart, setCart] = useState<Cart>({})
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [placed, setPlaced] = useState<PlacedOrder | null>(null)
  const lines = useMemo(() => cartLines(cart, menu), [cart, menu])
  const count = cartCount(lines)
  useEffect(() => {
    onCart?.(count > 0)
    return () => onCart?.(false)
  }, [count, onCart])
  const order = useMutation({
    mutationFn: () =>
      placeGuestOrder(
        code,
        lines.map((l) => ({ product_id: l.item.id, quantity: l.quantity })),
        note.trim() || null,
        (['ru', 'kz', 'en'] as const).find((l) => l === i18n.language) ?? 'ru',
        billing,
      ),
    onSuccess: (done) => {
      setPlaced(done)
      setCart({})
      setNote('')
      setOpen(false)
      // What is left changed: the menu reads anew.
      void queryClient.invalidateQueries({ queryKey: ['guest-panel', code] })
      if (done.whatsapp_url) window.location.assign(done.whatsapp_url)
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: ['guest-panel', code] }),
  })
  const status = isAxiosError(order.error) ? order.error.response?.status : undefined
  const detail = isAxiosError(order.error) ? String(order.error.response?.data?.detail ?? '') : ''
  const failure = !order.isError
    ? null
    : status === 409 && /hour/.test(detail)
      ? t('guestPanel.minibar.closedNow', { opens: hours?.opens ?? '' })
      : t(status === 409 ? 'guestPanel.minibar.outOfStock' : status === 429 ? 'guestPanel.minibar.tooMany' : 'guestPanel.minibar.failed')

  function stepper(item: MenuItem, size: 'card' | 'line' = 'card') {
    const quantity = cart[item.id] ?? 0
    const box = 'h-9 w-9'
    if (quantity === 0 && size === 'card') {
      return (
        <button
          type="button"
          onClick={() => setCart((c) => changeCart(c, item, 1))}
          disabled={item.max_quantity < 1 || blocked}
          aria-label={t('guestPanel.minibar.more', { name: item.name })}
          className={`flex ${box} items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] disabled:opacity-30`}
        >
          <Plus className="h-5 w-5" aria-hidden />
        </button>
      )
    }
    return (
      <div className={`flex items-center gap-1 rounded-full bg-[#F3F3F6] p-0.5 ${size === 'card' ? 'w-full justify-between' : ''}`}>
        <button type="button" onClick={() => setCart((c) => changeCart(c, item, -1))} aria-label={t('guestPanel.minibar.less', { name: item.name })} className={`flex ${box} items-center justify-center rounded-full bg-white shadow-sm`}>
          <Minus className="h-4 w-4" aria-hidden />
        </button>
        <span className="w-6 text-center text-[15px] font-semibold tabular-nums">{quantity}</span>
        <button type="button" onClick={() => setCart((c) => changeCart(c, item, 1))} disabled={quantity >= item.max_quantity} aria-label={t('guestPanel.minibar.more', { name: item.name })} className={`flex ${box} items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] disabled:opacity-30`}>
          <Plus className="h-4 w-4" aria-hidden />
        </button>
      </div>
    )
  }

  const groups = byCategory(menu)

  return (
    <section aria-label={t('guestPanel.minibar.title')} className="rounded-[28px] bg-white p-5">
      <h2 className="flex items-center gap-2.5 text-[17px] font-semibold text-[#111114]">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
          <ShoppingBag className="h-4 w-4" aria-hidden />
        </span>
        {t('guestPanel.minibar.title')}
      </h2>
      {hours && (
        <p className={`mt-1 text-[13px] ${closedNow ? 'font-semibold text-[#111114]' : 'text-[#6B6B74]'}`}>
          {closedNow ? t('guestPanel.minibar.closedNow', hours) : t('guestPanel.minibar.hours', hours)}
        </p>
      )}
      {placed && <OrderPlaced placed={placed} />}
      {blocked && <p className="mt-2 text-[13px] text-[#6B6B74]">{t('guestPanel.minibar.blocked')}</p>}
      {groups.length > 1 && (
        <div className="-mx-5 mt-3 flex gap-2 overflow-x-auto px-5 pb-1">
          {groups.map(([category]) => (
            <a key={category} href={`#minibar-${encodeURIComponent(category)}`} className="shrink-0 rounded-full bg-[#F3F3F6] px-3.5 py-1.5 text-[13px] font-semibold text-[#2A2A30]">
              {category || t('guestPanel.minibar.other')}
            </a>
          ))}
        </div>
      )}
      {groups.map(([category, items]) => (
        <div key={category} id={`minibar-${encodeURIComponent(category)}`} className="mt-4 scroll-mt-4">
          {category && <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-wider text-[#6B6B74]">{category}</h3>}
          <div className="grid grid-cols-2 gap-3 @2xl/guest:grid-cols-3">
            {items.map((item) => (
              <div key={item.id} data-testid="menu-item" className="flex flex-col overflow-hidden rounded-2xl bg-[#F3F3F6]">
                {item.photo_url ? (
                  <GuestPhoto src={item.photo_url} sizes="(min-width: 480px) 240px, 50vw" alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" />
                ) : (
                  <span className="flex aspect-[4/3] w-full items-center justify-center bg-[#F3F3F6] text-gray-300">
                    <Package className="h-8 w-8" aria-hidden />
                  </span>
                )}
                <div className="flex flex-1 flex-col gap-2 p-3">
                  <p dir="auto" className="line-clamp-2 text-[15px] font-medium leading-snug text-[#111114]">{item.name}</p>
                  {cart[item.id] ? (
                    <div className="mt-auto flex flex-col gap-2">
                      <span className="text-[15px] font-semibold tabular-nums">{money(item.price, locale)}</span>
                      {stepper(item)}
                    </div>
                  ) : (
                    <div className="mt-auto flex items-center justify-between gap-1">
                      <span className="text-[15px] font-semibold tabular-nums">{money(item.price, locale)}</span>
                      {stepper(item)}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}

      {count > 0 && <OrderBar label={t('guestPanel.minibar.cart', { qty: count })} total={cartTotal(lines)} locale={locale} onOpen={() => setOpen(true)} />}

      {open && (
        <OrderSheet
          onClose={() => setOpen(false)}
          total={cartTotal(lines)}
          locale={locale}
          note={note}
          onNote={setNote}
          noteHint={t('guestPanel.minibar.noteHint')}
          payment={<PayChoice ways={ways} billing={billing} onChoose={setChosen} />}
          notice={
            <>
              {closedNow && hours && <p className="text-sm font-semibold text-[#111114]">{t('guestPanel.minibar.closedNow', hours)}</p>}
              {failure && <p role="alert" className="text-sm text-[#8A5A00]">{failure}</p>}
            </>
          }
          onSend={() => order.mutate()}
          disabled={order.isPending || count === 0 || closedNow}
        >
          {lines.map(({ item, quantity }) => (
            <div key={item.id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {stepper(item, 'line')}
              <span className="w-24 text-end font-semibold">{money(item.price * quantity, locale)}</span>
            </div>
          ))}
        </OrderSheet>
      )}
    </section>
  )
}
