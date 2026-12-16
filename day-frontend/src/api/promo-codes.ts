import apiClient from './client'

/** A host's discount a guest types when booking. Decimals come as strings ("10.00"). A code is
 *  switched off, never deleted: it stays on the bookings it brought. */
export interface PromoCode {
  id: string
  code: string
  discount_percent: string | null
  discount_fixed: string | null
  /** The last day to book with the code, inclusive. */
  book_until: string | null
  /** The nights the code covers, both ends inclusive; either may be empty. */
  stay_from: string | null
  stay_until: string | null
  min_nights: number
  /** null: no limit. */
  max_uses: number | null
  once_per_guest: boolean
  is_active: boolean
  created_at: string | null
  /** The bookings made with the code, cancelled ones not counted. */
  uses: number
}

/** What a change may send. A date or the limit is cleared with null; the discount's other kind is cleared too. */
export interface PromoCodeChange {
  discount_percent?: string | null
  discount_fixed?: string | null
  book_until?: string | null
  stay_from?: string | null
  stay_until?: string | null
  min_nights?: number
  max_uses?: number | null
  once_per_guest?: boolean
  is_active?: boolean
}

export interface PromoCodeInput extends PromoCodeChange {
  code: string
}

export async function listPromoCodes(): Promise<PromoCode[]> {
  const res = await apiClient.get<PromoCode[]>('/promo-codes', { params: { include_inactive: true } })
  return res.data
}

export async function createPromoCode(data: PromoCodeInput): Promise<PromoCode> {
  const res = await apiClient.post<PromoCode>('/promo-codes', data)
  return res.data
}

export async function updatePromoCode(id: string, data: PromoCodeChange): Promise<PromoCode> {
  const res = await apiClient.patch<PromoCode>(`/promo-codes/${id}`, data)
  return res.data
}
