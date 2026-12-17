import { createFileRoute } from '@tanstack/react-router'
import AdminHostsPage from '../../pages/admin/AdminHostsPage'

export const Route = createFileRoute('/admin/hosts')({
  component: AdminHostsPage,
})
