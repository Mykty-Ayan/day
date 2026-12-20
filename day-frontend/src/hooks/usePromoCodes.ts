import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createPromoCode,
  listDayCodes,
  listPromoCodes,
  setDayCodeJoined,
  updatePromoCode,
  type PromoCodeChange,
  type PromoCodeInput,
} from '../api/promo-codes'

const PROMO_KEY = 'promo-codes'
const DAY_KEY = 'promo-codes-day'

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

/** The codes Day made that work now, and every one this company joined. */
export function useDayCodes(enabled = true) {
  return useQuery({ queryKey: [DAY_KEY], queryFn: listDayCodes, enabled })
}

// Read again after every try, even a refused one: a 409 means the list on screen is out of date.
export function useSetDayCodeJoined() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, joined }: { id: string; joined: boolean }) => setDayCodeJoined(id, joined),
    onSettled: () => qc.invalidateQueries({ queryKey: [DAY_KEY] }),
  })
}
