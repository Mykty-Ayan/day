import { useTranslation } from 'react-i18next'
import NumberInput from '../ui/number-input'

interface DetailsData {
  rooms: string
  beds: string
  max_guests: string
  bathrooms: string
  area_living: string
  area_total: string
}

interface Props {
  data: DetailsData
  onChange: (data: DetailsData) => void
  errors?: Record<string, string>
}

export default function PropertyFormStepDetails({ data, onChange, errors = {} }: Props) {
  const { t } = useTranslation()
  function update<K extends keyof DetailsData>(key: K, value: string) {
    onChange({ ...data, [key]: value })
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="details-rooms" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.rooms')}
          </label>
          <NumberInput
            id="details-rooms"
            value={data.rooms}
            onChange={(value) => update('rooms', value)}
            min={0}
            step={1}
            placeholder="2"
          />
        </div>
        <div>
          <label htmlFor="details-beds" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.beds')}
          </label>
          <NumberInput
            id="details-beds"
            value={data.beds}
            onChange={(value) => update('beds', value)}
            min={0}
            step={1}
            placeholder="3"
          />
          <p className="mt-1.5 text-xs text-ink-muted">{t('properties.form.bedsHint')}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="details-max-guests" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.maxGuests')}
          </label>
          <NumberInput
            id="details-max-guests"
            value={data.max_guests}
            onChange={(value) => update('max_guests', value)}
            min={1}
            max={50}
            step={1}
            placeholder="4"
          />
          {errors.max_guests ? (
            <p role="alert" className="mt-1.5 text-xs text-danger">{errors.max_guests}</p>
          ) : (
            <p className="mt-1.5 text-xs text-ink-muted">{t('properties.form.maxGuestsHint')}</p>
          )}
        </div>
        <div>
          <label htmlFor="details-bathrooms" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.bathrooms')}
          </label>
          <NumberInput
            id="details-bathrooms"
            value={data.bathrooms}
            onChange={(value) => update('bathrooms', value)}
            min={1}
            max={50}
            step={1}
            placeholder="1"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="details-living-area" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.livingArea')}
          </label>
          <NumberInput
            id="details-living-area"
            value={data.area_living}
            onChange={(value) => update('area_living', value)}
            min={0}
            step={0.1}
            placeholder="45"
          />
        </div>
        <div>
          <label htmlFor="details-total-area" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.totalArea')}
          </label>
          <NumberInput
            id="details-total-area"
            value={data.area_total}
            onChange={(value) => update('area_total', value)}
            min={0}
            step={0.1}
            placeholder="60"
          />
        </div>
      </div>
    </div>
  )
}
