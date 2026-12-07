import apiClient from './client'

/** A personal link for a guest: the company's flats for the guest's nights (`/o/<code>`). */
export interface OfferLink {
  code: string
  url: string
  check_in: string
  check_out: string
  property_ids: string[]
}

export async function createOffer(body: {
  guest_name: string
  guest_phone: string
  check_in: string
  check_out: string
  guests: number
  property_ids: string[]
}): Promise<OfferLink> {
  const res = await apiClient.post<OfferLink>('/offers', body)
  return res.data
}
