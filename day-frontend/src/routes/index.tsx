import { createFileRoute, redirect } from '@tanstack/react-router'
import PublicCatalogPage from '../pages/public/PublicCatalogPage'

function signedIn(): boolean {
  try {
    return Boolean(localStorage.getItem('access_token'))
  } catch {
    // A browser that keeps storage closed holds no sign-in.
    return false
  }
}

// A signed-in user lands on today's check-ins/check-outs, the screen they open first
// every morning. Anyone else sees Day's first page: the catalogue of flats, and the way in for a host.
export const Route = createFileRoute('/')({
  beforeLoad: () => {
    if (signedIn()) throw redirect({ to: '/bookings/today' })
  },
  component: PublicCatalogPage,
})
