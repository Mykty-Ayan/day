import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, ConciergeBell, Package, Pencil, Plus } from 'lucide-react'
import Spinner from '../../components/ui/Spinner'
import LoadError from '../../components/ui/LoadError'
import { useCurrentUser } from '../../hooks/useAuth'
import { useMoney } from '../../hooks/useMoney'
import { useProducts } from '../../hooks/useInventory'
import type { Product, ProductKind } from '../../api/inventory'
import { stockIsLow } from '../../lib/inventory'
import GuestOrdersList from './GuestOrdersList'
import ProductSheet from './ProductSheet'
import StockSheet from './StockSheet'

const ADD =
  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-card px-3.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-page'
const TOOL =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-page hover:text-ink sm:h-9 sm:w-9'

/** The minibar and the services on one page: what to buy, the products and their stock, the services, and the guests' orders. */
export default function InventoryPage() {
  const { t } = useTranslation()
  const { data: user } = useCurrentUser()
  // Owner and manager: both keep the stock (inventory:manage); a cleaner has no business here.
  const allowed = user?.role === 'owner' || user?.role === 'manager'
  const { data: products = [], isLoading, isError, refetch } = useProducts(allowed)
  // A product or service being edited, or the kind of a new one.
  const [editing, setEditing] = useState<Product | ProductKind | null>(null)
  const [stocking, setStocking] = useState<Product | null>(null)

  if (!allowed) return <p className="p-6 text-sm text-ink-muted">{t('inventory.notAllowed')}</p>

  // A service has no stock: it is listed apart, never among the goods or what to buy.
  const goods = products.filter((p) => p.kind !== 'service')
  const services = products.filter((p) => p.kind === 'service')
  const toBuy = goods.filter((p) => p.to_buy > 0).sort((a, b) => b.to_buy - a.to_buy)
  // Products and stock sheets keep the product they opened with fresh: its stock moves under them.
  const live = (p: Product | null) => (p ? (products.find((x) => x.id === p.id) ?? p) : null)

  const productList = (
    <section aria-label={t('inventory.list')}>
      <h2 className="mb-2 text-sm font-semibold text-ink">
        {t('inventory.list')} {!isError && <span className="ml-1 tabular-nums text-ink-muted">{goods.length}</span>}
      </h2>
      {isLoading ? (
        <Spinner />
      ) : isError ? (
        <LoadError message={t('inventory.loadFailed')} onRetry={() => refetch()} />
      ) : goods.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-5 py-10 text-center">
          <p className="text-sm text-ink-muted">{t('inventory.empty')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
          {goods.map((p) => (
            <li key={p.id} data-testid="product-row">
              <ProductRow product={p} onStock={() => setStocking(p)} onEdit={() => setEditing(p)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )

  const serviceList = (
    <section aria-label={t('inventory.services.list')}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">
          {t('inventory.services.list')} {!isLoading && !isError && <span className="ml-1 tabular-nums text-ink-muted">{services.length}</span>}
        </h2>
        <button type="button" onClick={() => setEditing('service')} className={ADD}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('inventory.services.addButton')}
        </button>
      </div>
      {isLoading || isError ? null : services.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-5 py-10 text-center">
          <p className="text-sm text-ink-muted">{t('inventory.services.empty')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
          {services.map((p) => (
            <li key={p.id} data-testid="service-row">
              <ServiceRow service={p} onEdit={() => setEditing(p)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 sm:px-6 sm:py-6">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-ink">{t('inventory.title')}</h1>
        <button type="button" onClick={() => setEditing('goods')} className={ADD}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('inventory.addButton')}
        </button>
      </div>

      <div className="space-y-6">
        {toBuy.length > 0 && <ToBuy products={toBuy} onOpen={setStocking} />}
        {productList}
        {serviceList}
        <GuestOrdersList />
      </div>

      <ProductSheet
        product={typeof editing === 'string' ? null : live(editing)}
        kind={typeof editing === 'string' ? editing : undefined}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
      <StockSheet product={live(stocking)} onClose={() => setStocking(null)} />
    </div>
  )
}

function ProductRow({ product, onStock, onEdit }: { product: Product; onStock: () => void; onEdit: () => void }) {
  const { t } = useTranslation()
  const money = useMoney()
  const low = stockIsLow(product)
  return (
    <div className="flex items-center gap-3 px-4 py-3 sm:px-5">
      {product.photo_url ? (
        <img src={product.photo_url} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface-page text-ink-muted/60">
          <Package className="h-5 w-5" aria-hidden="true" />
        </span>
      )}
      <button type="button" onClick={onStock} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="min-w-0 flex-1">
          <span className={`block break-words text-sm font-semibold ${product.is_active ? 'text-ink' : 'text-ink-muted'}`}>{product.name}</span>
          <span className="block break-words text-xs text-ink-muted">
            {[product.category, money(product.price), product.is_active ? null : t('inventory.hidden')].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span
          data-testid="product-stock"
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${low ? 'bg-danger-soft text-danger' : 'bg-surface-page text-ink'}`}
        >
          {t('inventory.stock', { qty: product.stock })}
        </span>
        {/* A phone keeps the room for the name. */}
        <ChevronRight className="hidden h-4 w-4 shrink-0 text-ink-muted sm:block" aria-hidden="true" />
      </button>
      <button type="button" onClick={onEdit} aria-label={`${t('inventory.edit')}: ${product.name}`} title={t('inventory.edit')} className={TOOL}>
        <Pencil className="h-4 w-4" />
      </button>
    </div>
  )
}

/** A service: its price and, when set, its limits in words; no stock. The row opens it for editing. */
function ServiceRow({ service, onEdit }: { service: Product; onEdit: () => void }) {
  const { t } = useTranslation()
  const money = useMoney()
  const price = money(service.price)
  const details = [
    t(service.per_night ? 'inventory.services.priceNight' : 'inventory.services.priceOnce', { price }),
    service.daily_limit !== null ? t('inventory.services.limit', { qty: service.daily_limit }) : null,
    service.lead_hours > 0 ? t('inventory.services.lead', { hours: service.lead_hours }) : null,
    service.is_active ? null : t('inventory.services.hidden'),
  ].filter(Boolean)
  return (
    <button type="button" onClick={onEdit} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-page sm:px-5">
      {service.photo_url ? (
        <img src={service.photo_url} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface-page text-ink-muted/60">
          <ConciergeBell className="h-5 w-5" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`block break-words text-sm font-semibold ${service.is_active ? 'text-ink' : 'text-ink-muted'}`}>{service.name}</span>
        <span data-testid="service-details" className="block break-words text-xs text-ink-muted">
          {details.join(' · ')}
        </span>
      </span>
      <ChevronRight className="hidden h-4 w-4 shrink-0 text-ink-muted sm:block" aria-hidden="true" />
    </button>
  )
}

function ToBuy({ products, onOpen }: { products: Product[]; onOpen: (p: Product) => void }) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('inventory.toBuy')} className="rounded-2xl border border-warning/30 bg-warning-soft/50 p-4 sm:p-5">
      <h2 className="mb-2 text-sm font-semibold text-ink">
        {t('inventory.toBuy')} <span className="ml-1 tabular-nums text-ink-muted">{products.length}</span>
      </h2>
      <ul className="-mx-2">
        {products.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onOpen(p)}
              className="flex min-h-[40px] w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-sm hover:bg-warning-soft"
            >
              <span className="min-w-0 break-words text-ink">{p.name}</span>
              <span className="shrink-0 tabular-nums text-ink-muted">
                {t('inventory.toBuyLine', { qty: p.to_buy, stock: p.stock, par: p.par_level })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
