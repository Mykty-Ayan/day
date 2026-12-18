import { createFileRoute, redirect } from '@tanstack/react-router'
import { inGuestApp } from '../lib/guest-app'
import { daySide } from '../lib/guest-links'
import { ByAddress } from '../pages/public/ByAddress'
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
    // The guests' app opens the catalogue for a guest, whatever token a host left in this browser.
    if (inGuestApp()) return
    const side = daySide()
    if (side === 'guest') return
    if (signedIn()) throw redirect({ to: '/bookings/today' })
    if (side === 'cabinet') throw redirect({ to: '/login' })
  },
  component: () => (
    <ByAddress>
      <PublicCatalogPage />
    </ByAddress>
  ),
})
