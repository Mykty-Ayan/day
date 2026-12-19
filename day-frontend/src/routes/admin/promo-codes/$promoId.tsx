import { createFileRoute } from '@tanstack/react-router'
import AdminPromoCodePage from '../../../pages/admin/AdminPromoCodePage'

export const Route = createFileRoute('/admin/promo-codes/$promoId')({
  component: AdminPromoCodePage,
})
