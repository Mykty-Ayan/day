import { useState } from 'react'
import { CarFront, Footprints } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { NearbyPlace } from '../../types/property'

/** What is near the flat and how far, as the owner wrote it: on foot or by car.
 *  `shown`: so many at first, the rest by a button; without it, all of them. */
export function NearbyList({ places, shown = places.length }: { places: NearbyPlace[]; shown?: number }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  // One place behind a button would only take the button's own room.
  const short = !all && places.length > shown + 1
  return (
    <div>
      <ul className="flex flex-col" data-testid="nearby">
        {(short ? places.slice(0, shown) : places).map((place, n) => {
          const Icon = place.by === 'car' ? CarFront : Footprints
          return (
            <li key={`${place.name}-${n}`} className="flex items-center gap-3 border-b border-[#F0F0F3] py-2 last:border-0 last:pb-0">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]">
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              {/* The minutes beside the name; under it where the text is large or the phone narrow. */}
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
                <span dir="auto" className="min-w-24 flex-1 text-base font-semibold leading-snug [overflow-wrap:anywhere]">{place.name}</span>
                <span className="text-sm text-[#6B6B74]">
                  {t(place.by === 'car' ? 'guest.byCar' : 'guest.onFoot', { minutes: place.minutes })}
                </span>
              </span>
            </li>
          )
        })}
      </ul>
      {short && (
        <button type="button" onClick={() => setAll(true)} className="mt-4 h-12 w-full rounded-full bg-[#F3F3F6] text-base font-semibold">
          {t('guest.allAmenities', { count: places.length })}
        </button>
      )}
    </div>
  )
}
