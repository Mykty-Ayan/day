import { createFileRoute } from '@tanstack/react-router'
import { ByAddress } from '../pages/public/ByAddress'
import PublicCatalogPage from '../pages/public/PublicCatalogPage'

/** Day's common catalogue for guests: the flats of every company whose owner said yes. */
export const Route = createFileRoute('/catalog')({
  component: () => (
    <ByAddress>
      <PublicCatalogPage />
    </ByAddress>
  ),
})
