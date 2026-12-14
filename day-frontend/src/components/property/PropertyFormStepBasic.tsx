import { useTranslation } from 'react-i18next'
import type { PropertyType } from '../../types/property'

interface BasicData {
  name: string
  internal_name: string
  type: PropertyType
  description: string
  source_url: string
  whatsapp_product_url: string
  video_url: string
  listing_urls: string
  hourly_listing_urls: string
  /** The flat's page has it; the wizard does not ask it. */
  sales_start_date?: string
}

// Generic: the flat's page hands its whole form block and must get the same type back.
interface Props<T extends BasicData = BasicData> {
  data: T
  onChange: (data: T) => void
  errors: Partial<Record<keyof BasicData, string>>
  /** The wizard asks the names and the type alone; the rest is filled on the flat's page. */
  namesOnly?: boolean
}

const propertyTypeValues: PropertyType[] = ['apartment', 'house', 'room']

// The flat's listings by the kind of stay: field, input id, translation key.
const listingFields = [
  ['listing_urls', 'listing-urls', 'listingUrls'],
  ['hourly_listing_urls', 'hourly-listing-urls', 'hourlyListingUrls'],
] as const

// The links the CRM hands to guests, with their translation keys.
const linkFields = [
  ['whatsapp_product_url', 'whatsappProductUrl'],
  ['video_url', 'videoUrl'],
] as const

export default function PropertyFormStepBasic<T extends BasicData>({ data, onChange, errors, namesOnly = false }: Props<T>) {
  const { t } = useTranslation()
  function update<K extends keyof T>(key: K, value: T[K]) {
    onChange({ ...data, [key]: value })
  }

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="basic-public-name" className="block text-xs font-semibold text-ink-muted mb-1.5">
          {t('properties.form.publicName')}
        </label>
        <input
          id="basic-public-name"
          type="text"
          value={data.name}
          onChange={(e) => update('name', e.target.value)}
          placeholder={t('properties.form.publicNamePlaceholder')}
          className={`w-full bg-surface-card border rounded-xl p-3 outline-none focus:border-accent text-ink text-sm ${
            errors.name ? 'border-danger bg-danger-soft' : 'border-line-field'
          }`}
        />
        {errors.name && (
          <p className="text-danger text-xs mt-1">{errors.name}</p>
        )}
      </div>

      <div>
        <label htmlFor="basic-internal-name" className="block text-xs font-semibold text-ink-muted mb-1.5">
          {t('properties.form.internalName')}
        </label>
        <input
          id="basic-internal-name"
          type="text"
          value={data.internal_name}
          onChange={(e) => update('internal_name', e.target.value)}
          placeholder={t('properties.form.internalNamePlaceholder')}
          className={`w-full bg-surface-card border rounded-xl p-3 outline-none focus:border-accent text-ink text-sm ${
            errors.internal_name ? 'border-danger bg-danger-soft' : 'border-line-field'
          }`}
        />
        {errors.internal_name && (
          <p className="text-danger text-xs mt-1">{errors.internal_name}</p>
        )}
      </div>

      <div>
        <span id="basic-type" className="block text-xs font-semibold text-ink-muted mb-1.5">
          {t('properties.form.type')}
        </span>
        <div role="group" aria-labelledby="basic-type" className="flex flex-wrap gap-2">
          {propertyTypeValues.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={data.type === value}
              onClick={() => update('type', value)}
              className={`flex-1 min-w-[6rem] px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all ${
                data.type === value
                  ? 'bg-accent text-white border-accent'
                  : 'bg-surface-card text-ink border-line hover:bg-surface-page'
              }`}
            >
              {t(`common.${value}`)}
            </button>
          ))}
        </div>
      </div>

      {!namesOnly && data.sales_start_date !== undefined && (
        <div>
          <label htmlFor="basic-sales-start" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.salesStart')}
          </label>
          <input
            id="basic-sales-start"
            type="date"
            value={data.sales_start_date}
            onChange={(e) => update('sales_start_date', e.target.value)}
            aria-describedby="basic-sales-start-hint"
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
          <p id="basic-sales-start-hint" className="text-xs text-ink-muted mt-1">
            {t('properties.form.salesStartHint')}
          </p>
        </div>
      )}

      {!namesOnly && (
        <>
          <div>
            <label htmlFor="basic-description" className="block text-xs font-semibold text-ink-muted mb-1.5">
              {t('properties.form.description')}
            </label>
            <textarea
              id="basic-description"
              value={data.description}
              onChange={(e) => update('description', e.target.value)}
              placeholder={t('properties.form.descriptionPlaceholder')}
              rows={3}
              className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm resize-none"
            />
          </div>

          <div>
            <label htmlFor="basic-source-url" className="block text-xs font-semibold text-ink-muted mb-1.5">
              {t('properties.form.sourceUrl')}
            </label>
            <input
              id="basic-source-url"
              type="url"
              value={data.source_url}
              onChange={(e) => update('source_url', e.target.value)}
              placeholder={t('properties.form.sourceUrlPlaceholder')}
              className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
            />
          </div>

          {linkFields.map(([key, label]) => (
            <div key={key}>
              <label htmlFor={`basic-${key}`} className="block text-xs font-semibold text-ink-muted mb-1.5">
                {t(`properties.form.${label}`)}
              </label>
              <input
                id={`basic-${key}`}
                type="url"
                value={data[key]}
                onChange={(e) => update(key, e.target.value)}
                placeholder={t(`properties.form.${label}Placeholder`)}
                className={`w-full bg-surface-card border rounded-xl p-3 outline-none focus:border-accent text-ink text-sm ${
                  errors[key] ? 'border-danger bg-danger-soft' : 'border-line-field'
                }`}
              />
              {errors[key] && <p className="text-danger text-xs mt-1">{errors[key]}</p>}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

/** The flat's listings, nightly and hourly, one link per line. */
export function ListingLinksFields<T extends BasicData>({ data, onChange, errors }: Omit<Props<T>, 'namesOnly'>) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      {/* Krisha lists a flat once to rent by the night and once by the hour: the
          list the guest's link is in tells the CRM which stay they mean. */}
      {listingFields.map(([key, id, label]) => (
        <div key={key}>
          <label htmlFor={id} className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t(`properties.form.${label}`)}
          </label>
          <textarea
            id={id}
            rows={3}
            value={data[key]}
            onChange={(e) => onChange({ ...data, [key]: e.target.value })}
            placeholder={t(`properties.form.${label}Placeholder`)}
            className={`w-full resize-none bg-surface-card border rounded-xl p-3 outline-none focus:border-accent text-ink text-sm ${
              errors[key] ? 'border-danger bg-danger-soft' : 'border-line-field'
            }`}
          />
          {errors[key] ? (
            <p className="text-danger text-xs mt-1">{errors[key]}</p>
          ) : (
            <p className="text-ink-muted text-xs mt-1">{t(`properties.form.${label}Hint`)}</p>
          )}
        </div>
      ))}
    </div>
  )
}
