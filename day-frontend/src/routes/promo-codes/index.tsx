import { createFileRoute } from '@tanstack/react-router'
import PromoCodesPage from '../../pages/promo-codes/PromoCodesPage'

export const Route = createFileRoute('/promo-codes/')({
  component: PromoCodesPage,
})
