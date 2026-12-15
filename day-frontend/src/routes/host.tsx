import { createFileRoute } from '@tanstack/react-router'
import HostLandingPage from '../pages/public/HostLandingPage'

/** Day's page for hosts: what Day does, and the way to sign up. */
export const Route = createFileRoute('/host')({
  component: HostLandingPage,
})
