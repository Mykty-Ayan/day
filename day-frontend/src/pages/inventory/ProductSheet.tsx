import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, ConciergeBell, Package } from 'lucide-react'
import Button from '../../components/ui/Button'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import { Checkbox } from '../../components/ui/checkbox'
import { Sheet } from '../../components/ui/sheet'
import { showToast } from '../../components/ui/Toast'
import type { Product, ProductKind } from '../../api/inventory'
import { useArchiveProduct, useCreateProduct, useUpdateProduct, useUploadProductPhoto } from '../../hooks/useInventory'
import {
  emptyProductForm,
  emptyServiceForm,
  productFormError,
  productFormOf,
  productInput,
  serverReason,
  serviceFormError,
  serviceFormOf,
  serviceInput,
  type ProductForm,
  type ServiceForm,
} from '../../lib/inventory'

const INPUT = 'min-h-[44px] w-full min-w-0 rounded-xl border border-line bg-surface-card px-3 text-sm text-ink outline-none focus:border-accent'
const LABEL = 'text-xs font-semibold text-ink'

/** A new product or service, or its details, photo and archive, in a panel. `kind`: of a new one. */
export default function ProductSheet({
  product,
  kind = 'goods',
  open,
  onClose,
}: {
  product: Product | null
  kind?: ProductKind
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const service = (product?.kind ?? kind) === 'service'
  return (
    <Sheet open={open} onClose={onClose} title={product ? product.name : t(service ? 'inventory.services.add' : 'inventory.add')}>
      {open &&
        (service ? (
          <ServiceEditor key={product?.id ?? 'new'} product={product} onDone={onClose} />
        ) : (
          <ProductForm key={product?.id ?? 'new'} product={product} onDone={onClose} />
        ))}
    </Sheet>
  )
}

function ProductForm({ product, onDone }: { product: Product | null; onDone: () => void }) {
  const { t } = useTranslation()
  const create = useCreateProduct()
  const update = useUpdateProduct()
  const [form, setForm] = useState<ProductForm>(() => (product ? productFormOf(product) : emptyProductForm()))
  const [error, setError] = useState<string | null>(null)

  function set<K extends keyof ProductForm>(key: K, value: ProductForm[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setError(null)
  }

  async function save() {
    const problem = productFormError(form)
    if (problem) return setError(t(problem))
    try {
      if (product) await update.mutateAsync({ id: product.id, data: productInput(form) })
      else await create.mutateAsync(productInput(form))
      showToast('success', t('inventory.saved'))
      onDone()
    } catch (failure) {
      setError(serverReason(failure))
      showToast('error', t('inventory.failed'))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {product && <Photo product={product} />}

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <label htmlFor="product-name" className={LABEL}>{t('inventory.name')}</label>
        <input id="product-name" value={form.name} maxLength={120} onChange={(e) => set('name', e.target.value)} className={INPUT} />
        <div className="mt-2 grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-2">
            <label htmlFor="product-category" className={LABEL}>{t('inventory.category')}</label>
            <input
              id="product-category"
              value={form.category}
              maxLength={40}
              placeholder={t('inventory.categoryHint')}
              onChange={(e) => set('category', e.target.value)}
              className={INPUT}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="product-price" className={LABEL}>{t('inventory.price')}</label>
            <input id="product-price" inputMode="decimal" value={form.price} onChange={(e) => set('price', e.target.value)} className={INPUT} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="product-par" className={LABEL}>{t('inventory.par')}</label>
            <input
              id="product-par"
              inputMode="numeric"
              value={form.par_level}
              placeholder={t('inventory.parHint')}
              onChange={(e) => set('par_level', e.target.value)}
              className={INPUT}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="product-order" className={LABEL}>{t('inventory.order')}</label>
            <input id="product-order" inputMode="numeric" value={form.sort_order} onChange={(e) => set('sort_order', e.target.value)} className={INPUT} />
          </div>
        </div>
        <label className="mt-3 flex min-h-[44px] items-center gap-3 text-sm text-ink">
          <Checkbox id="product-active" checked={form.is_active} onCheckedChange={(checked) => set('is_active', checked === true)} />
          {t('inventory.active')}
        </label>
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <Button type="submit" disabled={create.isPending || update.isPending} className="mt-2">
          {t('inventory.save')}
        </Button>
      </form>

      {product && <Archive product={product} onDone={onDone} />}
    </div>
  )
}

/** A service: what it is for guests, how it is priced, how many there are for a night and how early to order. */
function ServiceEditor({ product, onDone }: { product: Product | null; onDone: () => void }) {
  const { t } = useTranslation()
  const create = useCreateProduct()
  const update = useUpdateProduct()
  const [form, setForm] = useState<ServiceForm>(() => (product ? serviceFormOf(product) : emptyServiceForm()))
  const [error, setError] = useState<string | null>(null)

  function set<K extends keyof ServiceForm>(key: K, value: ServiceForm[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setError(null)
  }

  async function save() {
    const problem = serviceFormError(form)
    if (problem) return setError(t(problem))
    try {
      if (product) await update.mutateAsync({ id: product.id, data: serviceInput(form, false) })
      else await create.mutateAsync(serviceInput(form, true))
      showToast('success', t('inventory.services.saved'))
      onDone()
    } catch (failure) {
      setError(serverReason(failure))
      showToast('error', t('inventory.failed'))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {product && <Photo product={product} />}

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <label htmlFor="service-name" className={LABEL}>{t('inventory.name')}</label>
        <input id="service-name" value={form.name} maxLength={120} onChange={(e) => set('name', e.target.value)} className={INPUT} />
        <label htmlFor="service-description" className={`mt-2 ${LABEL}`}>{t('inventory.services.description')}</label>
        <textarea
          id="service-description"
          value={form.description}
          maxLength={2000}
          rows={3}
          onChange={(e) => set('description', e.target.value)}
          className={`${INPUT} py-2.5`}
        />
        <label htmlFor="service-price" className={`mt-2 ${LABEL}`}>{t('inventory.price')}</label>
        <input id="service-price" inputMode="decimal" value={form.price} onChange={(e) => set('price', e.target.value)} className={INPUT} />
        <span className={`mt-2 ${LABEL}`}>{t('inventory.services.pricing')}</span>
        <div role="radiogroup" aria-label={t('inventory.services.pricing')} className="flex flex-wrap gap-2">
          {([false, true] as const).map((perNight) => (
            <button
              key={String(perNight)}
              type="button"
              role="radio"
              aria-checked={form.per_night === perNight}
              onClick={() => set('per_night', perNight)}
              className={`min-h-[40px] rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                form.per_night === perNight ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-ink hover:bg-surface-page'
              }`}
            >
              {t(perNight ? 'inventory.services.perNight' : 'inventory.services.once')}
            </button>
          ))}
        </div>
        <label htmlFor="service-limit" className={`mt-2 ${LABEL}`}>{t('inventory.services.dailyLimit')}</label>
        <input
          id="service-limit"
          inputMode="numeric"
          value={form.daily_limit}
          placeholder={t('inventory.services.dailyLimitEmpty')}
          aria-describedby="service-limit-hint"
          onChange={(e) => set('daily_limit', e.target.value)}
          className={INPUT}
        />
        <p id="service-limit-hint" className="text-xs text-ink-muted">{t('inventory.services.dailyLimitHint')}</p>
        <label htmlFor="service-lead" className={`mt-2 ${LABEL}`}>{t('inventory.services.leadHours')}</label>
        <input
          id="service-lead"
          inputMode="numeric"
          value={form.lead_hours}
          placeholder={t('inventory.services.leadHoursEmpty')}
          onChange={(e) => set('lead_hours', e.target.value)}
          className={INPUT}
        />
        <label htmlFor="service-order" className={`mt-2 ${LABEL}`}>{t('inventory.order')}</label>
        <input id="service-order" inputMode="numeric" value={form.sort_order} onChange={(e) => set('sort_order', e.target.value)} className={INPUT} />
        <label className="mt-3 flex min-h-[44px] items-center gap-3 text-sm text-ink">
          <Checkbox id="service-active" checked={form.is_active} onCheckedChange={(checked) => set('is_active', checked === true)} />
          {t('inventory.services.active')}
        </label>
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <Button type="submit" disabled={create.isPending || update.isPending} className="mt-2">
          {t('inventory.save')}
        </Button>
      </form>

      {product && <Archive product={product} onDone={onDone} />}
    </div>
  )
}

/** The picture guests see; a new product or service gets one after it is saved. */
function Photo({ product }: { product: Product }) {
  const { t } = useTranslation()
  const upload = useUploadProductPhoto()

  async function photo(file: File | undefined) {
    if (!file) return
    try {
      await upload.mutateAsync({ id: product.id, file })
      showToast('success', t('inventory.photoSaved'))
    } catch (failure) {
      showToast('error', serverReason(failure) ?? t('inventory.failed'))
    }
  }

  return (
    <div className="flex items-center gap-3">
      {product.photo_url ? (
        <img src={product.photo_url} alt="" className="h-16 w-16 rounded-xl object-cover" />
      ) : (
        <span className="flex h-16 w-16 items-center justify-center rounded-xl bg-surface-page text-ink-muted/60">
          {product.kind === 'service' ? <ConciergeBell className="h-6 w-6" aria-hidden="true" /> : <Package className="h-6 w-6" aria-hidden="true" />}
        </span>
      )}
      <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-line px-3.5 text-sm font-semibold text-ink hover:bg-surface-page">
        <Camera className="h-4 w-4" aria-hidden="true" />
        {product.photo_url ? t('inventory.photoChange') : t('inventory.photo')}
        <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => photo(e.target.files?.[0])} />
      </label>
    </div>
  )
}

/** Archive after a question, worded for a product or a service. */
function Archive({ product, onDone }: { product: Product; onDone: () => void }) {
  const { t } = useTranslation()
  const archive = useArchiveProduct()
  const [archiving, setArchiving] = useState(false)
  const words = product.kind === 'service' ? 'inventory.services' : 'inventory'

  return (
    <>
      <Button variant="secondary" onClick={() => setArchiving(true)}>
        {t('inventory.archive')}
      </Button>
      <ConfirmDialog
        open={archiving}
        title={t(`${words}.archiveTitle`)}
        message={t(`${words}.archiveConfirm`, { name: product.name })}
        confirmLabel={t('inventory.archive')}
        variant="danger"
        loading={archive.isPending}
        onConfirm={async () => {
          try {
            await archive.mutateAsync(product.id)
            showToast('success', t(`${words}.archived`))
            setArchiving(false)
            onDone()
          } catch {
            showToast('error', t('inventory.failed'))
          }
        }}
        onCancel={() => setArchiving(false)}
      />
    </>
  )
}
