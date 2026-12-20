import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createDayPromoCode, getDayPromoCode, listDayPromoCodes, setDayPromoCodeActive } from '../api/day'
import type { PromoCodeInput } from '../api/promo-codes'

const KEY = 'day-promo-codes'

export function useDayPromoCodes() {
  return useQuery({ queryKey: [KEY], queryFn: listDayPromoCodes, retry: false })
}

export function useDayPromoCode(id: string) {
  return useQuery({ queryKey: [KEY, id], queryFn: () => getDayPromoCode(id), retry: false })
}

// One key prefix: the list and every open code are read again after a change.
export function useCreateDayPromoCode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: PromoCodeInput) => createDayPromoCode(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  })
}

export function useSetDayPromoCodeActive() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => setDayPromoCodeActive(id, isActive),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  })
}
