import { createFileRoute } from '@tanstack/react-router'
import GuestFriendsPage from '../../pages/public/GuestFriendsPage'

/** The guest's cabinet: «Друзьям», the personal code and the discounts for friends who stayed. */
export const Route = createFileRoute('/me/friends')({
  component: GuestFriendsPage,
})
