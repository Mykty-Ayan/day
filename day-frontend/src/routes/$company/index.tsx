import { createFileRoute } from '@tanstack/react-router'
import { cityBySlug } from '../../lib/cities'
import { ByAddress } from '../../pages/public/ByAddress'
import PublicCatalogPage from '../../pages/public/PublicCatalogPage'
import PublicCompanyPage from '../../pages/public/PublicCompanyPage'

/** A company's page for guests: its flats, its rules, how to reach it. A city's word
 *  (/almaty) is no company's: it is the catalogue's page of that city. */
export const Route = createFileRoute('/$company/')({
  component: function PublicCompanyRoute() {
    const { company } = Route.useParams()
    const city = cityBySlug(company)
    return <ByAddress>{city ? <PublicCatalogPage key={city.slug} city={city} /> : <PublicCompanyPage slug={company} />}</ByAddress>
  },
})
