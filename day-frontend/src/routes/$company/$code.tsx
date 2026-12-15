import { createFileRoute } from '@tanstack/react-router'
import PublicStayPage from '../../pages/public/PublicStayPage'

/** A flat's page for guests: opened by its link, with no sign-in. */
export const Route = createFileRoute('/$company/$code')({
  component: function PublicStayRoute() {
    const { company, code } = Route.useParams()
    return <PublicStayPage company={company} code={code} />
  },
})
