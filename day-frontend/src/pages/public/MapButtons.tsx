import { Map as MapIcon, MapPinned, Navigation } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { MapLink } from '../../lib/guest-panel'

const ICONS = { map2gis: Navigation, mapYandex: MapIcon, mapGoogle: MapPinned } as const

/** The place on the guest's own map: 2GIS, Yandex and Google, the same three on every guest page. */
export function MapButtons({ links }: { links: MapLink[] }) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-2">
      {links.map(({ map, url }) => {
        const Icon = ICONS[map]
        return (
          <a key={map} href={url} target="_blank" rel="noopener noreferrer" className="flex h-12 items-center justify-center gap-2 rounded-full bg-[#F3F3F6] text-sm font-semibold">
            <Icon className="h-4 w-4 shrink-0" aria-hidden />
            {t(`guest.${map}`)}
          </a>
        )
      })}
    </div>
  )
}
