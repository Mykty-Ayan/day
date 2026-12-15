import { createFileRoute } from '@tanstack/react-router'
import PublicCatalogPage from '../pages/public/PublicCatalogPage'

/** Day's common catalogue for guests: the flats of every company whose owner said yes. */
export const Route = createFileRoute('/catalog')({
  component: PublicCatalogPage,
})
