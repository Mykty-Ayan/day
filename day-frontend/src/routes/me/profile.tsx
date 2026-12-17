import { createFileRoute } from '@tanstack/react-router'
import GuestProfilePage from '../../pages/public/GuestProfilePage'

/** The guest's cabinet: «Профиль». */
export const Route = createFileRoute('/me/profile')({
  component: GuestProfilePage,
})
