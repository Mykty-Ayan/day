import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { findMapPoint } from '../../api/properties'
import { is2gisLink } from '../../pages/properties/propertyForm'
import { CITIES } from '../../lib/cities'

interface AddressData {
  map_url: string
  city: string
  address_full: string
  apartment_number: string
  entrance: string
  block: string
  floor: string
  complex_name: string
  floors_total: string
  latitude: string
  longitude: string
}

interface Props {
  data: AddressData
  onChange: (data: AddressData) => void
  errors?: Partial<Record<keyof AddressData, string>>
  /** True from a new 2GIS link until its point is in: saving then would keep the old point. */
  onLooking?: (looking: boolean) => void
}

type Lookup = 'idle' | 'looking' | 'found' | 'missing'

// The city is the owner's own word, and guests search by it: the list (src/lib/cities.ts, each
// with its page in the catalogue) steers everyone to one spelling. Its limit: a city typed another
// way is another city in the search. The way up is a list of cities kept on the server, with their
// names in each language.

export default function PropertyFormStepAddress({ data, onChange, errors = {}, onLooking }: Props) {
  const { t } = useTranslation()
  // The newest form: a point that comes back late must not undo what was typed meanwhile.
  const latest = useRef(data)
  latest.current = data
  // The form as it opened: a link with its point already in, nothing to look up.
  // A link without its point is looked up at once, so it gets one.
  const opened = useRef(data)
  const [lookup, setLookup] = useState<Lookup>('idle')

  useEffect(() => {
    const url = data.map_url.trim()
    const now = latest.current
    const asOpened =
      url === opened.current.map_url.trim() &&
      opened.current.latitude.trim() !== '' &&
      opened.current.longitude.trim() !== '' &&
      now.latitude === opened.current.latitude &&
      now.longitude === opened.current.longitude
    if (asOpened || !is2gisLink(url)) {
      setLookup('idle')
      return
    }
    // Looking from the first moment, the pause too: Save waits for the point.
    setLookup('looking')
    let gone = false
    // Once the typing stops: a pasted link is one change and goes after the pause.
    const timer = setTimeout(() => {
      findMapPoint(url)
        .then((point) => {
          if (gone) return
          onChange({ ...latest.current, latitude: String(point.latitude), longitude: String(point.longitude) })
          setLookup('found')
        })
        .catch(() => {
          if (!gone) setLookup('missing')
        })
    }, 400)
    return () => {
      gone = true
      clearTimeout(timer)
    }
    // onChange is a new function on each render of the parent; the link alone starts a lookup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.map_url])

  useEffect(() => {
    onLooking?.(lookup === 'looking')
  }, [lookup, onLooking])

  function update<K extends keyof AddressData>(key: K, value: string) {
    // A new 2GIS link takes the old point away at once: if its own point is not found,
    // the link must not be saved with the point of another place.
    if (key === 'map_url' && value.trim() !== data.map_url.trim() && is2gisLink(value)) {
      onChange({ ...data, map_url: value, latitude: '', longitude: '' })
      return
    }
    onChange({ ...data, [key]: value })
  }

  const hint = {
    idle: t('properties.form.mapUrlHint'),
    looking: t('properties.form.mapPointLooking'),
    found: t('properties.form.mapPointFound'),
    missing: t('properties.form.mapPointMissing'),
  }[lookup]

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="address-map-url" className="block text-xs font-semibold text-ink-muted mb-1.5">
          {t('properties.form.mapUrl')}
        </label>
        <input
          id="address-map-url"
          type="url"
          inputMode="url"
          value={data.map_url}
          onChange={(e) => update('map_url', e.target.value)}
          placeholder={t('properties.form.mapUrlPlaceholder')}
          aria-invalid={errors.map_url ? true : undefined}
          aria-describedby="address-map-url-hint"
          className={`w-full bg-surface-card border rounded-xl p-3 outline-none focus:border-accent text-ink text-sm ${
            errors.map_url ? 'border-danger bg-danger-soft' : 'border-line-field'
          }`}
        />
        <p
          id="address-map-url-hint"
          role="status"
          className={`text-xs mt-1 ${errors.map_url || lookup === 'missing' ? 'text-danger' : 'text-ink-muted'}`}
        >
          {errors.map_url ?? hint}
        </p>
      </div>

      <div>
        <label htmlFor="address-city" className="block text-xs font-semibold text-ink-muted mb-1.5">
          {t('properties.form.city')}
        </label>
        <input
          id="address-city"
          type="text"
          list="address-cities"
          maxLength={100}
          value={data.city}
          onChange={(e) => update('city', e.target.value)}
          placeholder={t('properties.form.cityPlaceholder')}
          className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
        />
        <datalist id="address-cities">
          {CITIES.map((city) => (
            <option key={city.slug} value={city.name} />
          ))}
        </datalist>
      </div>

      <div>
        <label htmlFor="address-full-address" className="block text-xs font-semibold text-ink-muted mb-1.5">
          {t('properties.form.fullAddress')}
        </label>
        <input
          id="address-full-address"
          type="text"
          value={data.address_full}
          onChange={(e) => update('address_full', e.target.value)}
          placeholder={t('properties.form.fullAddressPlaceholder')}
          className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="address-complex-name" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.complexName')}
          </label>
          <input
            id="address-complex-name"
            type="text"
            value={data.complex_name}
            onChange={(e) => update('complex_name', e.target.value)}
            placeholder={t('properties.form.complexNamePlaceholder')}
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
        </div>
        <div>
          <label htmlFor="address-floors-total" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.floorsTotal')}
          </label>
          <input
            id="address-floors-total"
            type="number"
            min={1}
            value={data.floors_total}
            onChange={(e) => update('floors_total', e.target.value)}
            placeholder={t('properties.form.floorsTotalPlaceholder')}
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="address-apartment-number" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.apartmentNumber')}
          </label>
          <input
            id="address-apartment-number"
            type="text"
            value={data.apartment_number}
            onChange={(e) => update('apartment_number', e.target.value)}
            placeholder={t('properties.form.apartmentNumberPlaceholder')}
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
        </div>
        <div>
          <label htmlFor="address-entrance" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.entrance')}
          </label>
          <input
            id="address-entrance"
            type="text"
            value={data.entrance}
            onChange={(e) => update('entrance', e.target.value)}
            placeholder={t('properties.form.entrancePlaceholder')}
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="address-block" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.block')}
          </label>
          <input
            id="address-block"
            type="text"
            value={data.block}
            onChange={(e) => update('block', e.target.value)}
            placeholder={t('properties.form.blockPlaceholder')}
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
        </div>
        <div>
          <label htmlFor="address-floor" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.floor')}
          </label>
          <input
            id="address-floor"
            type="text"
            value={data.floor}
            onChange={(e) => update('floor', e.target.value)}
            placeholder={t('properties.form.floorPlaceholder')}
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="address-latitude" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.latitude')}
          </label>
          <input
            id="address-latitude"
            type="text"
            value={data.latitude}
            onChange={(e) => update('latitude', e.target.value)}
            placeholder={t('properties.form.latitudePlaceholder')}
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
        </div>
        <div>
          <label htmlFor="address-longitude" className="block text-xs font-semibold text-ink-muted mb-1.5">
            {t('properties.form.longitude')}
          </label>
          <input
            id="address-longitude"
            type="text"
            value={data.longitude}
            onChange={(e) => update('longitude', e.target.value)}
            placeholder={t('properties.form.longitudePlaceholder')}
            className="w-full bg-surface-card border border-line-field rounded-xl p-3 outline-none focus:border-accent text-ink text-sm"
          />
        </div>
      </div>
    </div>
  )
}
