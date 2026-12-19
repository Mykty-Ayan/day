import { createFileRoute } from '@tanstack/react-router'
import AdminPromoCodesPage from '../../../pages/admin/AdminPromoCodesPage'

export const Route = createFileRoute('/admin/promo-codes/')({
  component: AdminPromoCodesPage,
})
