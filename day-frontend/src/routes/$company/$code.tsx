import { createFileRoute } from '@tanstack/react-router'
import { cityBySlug, complexBySlug } from '../../lib/cities'
import { ByAddress } from '../../pages/public/ByAddress'
import PublicCatalogPage from '../../pages/public/PublicCatalogPage'
import PublicStayPage from '../../pages/public/PublicStayPage'

/** A flat's page for guests: opened by its link, with no sign-in. After a city's word it is the
 *  catalogue's page of a residential complex there (/almaty/zhk-…). */
export const Route = createFileRoute('/$company/$code')({
  component: function PublicStayRoute() {
    const { company, code } = Route.useParams()
    const city = cityBySlug(company)
    const complex = complexBySlug(company, code)
    return (
      <ByAddress>
        {city && complex ? <PublicCatalogPage key={complex.slug} city={city} complex={complex} /> : <PublicStayPage company={company} code={code} />}
      </ByAddress>
    )
  },
})
