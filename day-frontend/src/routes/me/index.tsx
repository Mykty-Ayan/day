import { createFileRoute } from '@tanstack/react-router'
import GuestBookingsPage from '../../pages/public/GuestBookingsPage'

/** The guest's cabinet in the guests' Telegram Mini App: «Брони». Signs in from Telegram, not by a link. */
export const Route = createFileRoute('/me/')({
  component: GuestBookingsPage,
})
