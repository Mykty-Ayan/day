import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { getPublicGuides, pageLanguage } from '../../api/public'
import { LinkCard } from './LinkCard'

/** Day's articles for guests, on the catalogue's pages and under an article (`but`: that one is left out).
 *  Nothing while they load or when they do not: no page waits for them. */
export function GuideLinks({ locale, but }: { locale: string; but?: string }) {
  const { t } = useTranslation()
  const lang = pageLanguage(locale)
  const guides = useQuery({ queryKey: ['public-guides', lang], queryFn: () => getPublicGuides(lang), staleTime: Infinity })
  const links = (guides.data ?? []).filter((guide) => guide.slug !== but).map((guide) => ({ href: `/guide/${guide.slug}`, label: guide.title }))
  if (links.length === 0) return null
  return <LinkCard id="guide-links" title={t('guestCatalog.guides')} links={links} />
}
