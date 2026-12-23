import { createFileRoute } from '@tanstack/react-router'
import { ByAddress } from '../../pages/public/ByAddress'
import PublicGuidePage from '../../pages/public/PublicGuidePage'

/** An article of Day's for guests. */
export const Route = createFileRoute('/guide/$slug')({
  component: function PublicGuideRoute() {
    const { slug } = Route.useParams()
    return (
      <ByAddress>
        <PublicGuidePage slug={slug} />
      </ByAddress>
    )
  },
})
