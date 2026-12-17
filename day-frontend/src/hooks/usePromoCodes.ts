import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createPromoCode, listPromoCodes, updatePromoCode, type PromoCodeChange, type PromoCodeInput } from '../api/promo-codes'

const PROMO_KEY = 'promo-codes'

/** Every code, switched-off ones too: a booking that used one still names it. */
export function usePromoCodes(enabled = true) {
  return useQuery({ queryKey: [PROMO_KEY], queryFn: listPromoCodes, enabled })
}

export function useCreatePromoCode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: PromoCodeInput) => createPromoCode(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: [PROMO_KEY] }),
  })
}

export function useUpdatePromoCode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: PromoCodeChange }) => updatePromoCode(id, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: [PROMO_KEY] }),
  })
}
