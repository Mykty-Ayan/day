import { createFileRoute } from '@tanstack/react-router'
import PublicCompanyPage from '../../pages/public/PublicCompanyPage'

/** A company's page for guests: its flats, its rules, how to reach it. */
export const Route = createFileRoute('/$company/')({
  component: function PublicCompanyRoute() {
    const { company } = Route.useParams()
    return <PublicCompanyPage slug={company} />
  },
})
