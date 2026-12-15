import { createFileRoute, redirect } from '@tanstack/react-router'
import { daySide } from '../lib/guest-links'
import PublicCatalogPage from '../pages/public/PublicCatalogPage'

function signedIn(): boolean {
  try {
    return Boolean(localStorage.getItem('access_token'))
  } catch {
    // A browser that keeps storage closed holds no sign-in.
    return false
  }
}

// The guests' address shows everyone Day's first page: the catalogue of flats, and the way in
// for a host. The cabinet's address opens on today's check-ins/check-outs, the screen a host
// opens first every morning, or on signing in. One address for both, as on a stand: a signed-in
// user gets the cabinet, anyone else the catalogue.
export const Route = createFileRoute('/')({
  beforeLoad: () => {
    const side = daySide()
    if (side === 'guest') return
    if (signedIn()) throw redirect({ to: '/bookings/today' })
    if (side === 'cabinet') throw redirect({ to: '/login' })
  },
  component: PublicCatalogPage,
})
