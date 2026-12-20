import apiClient from './client'
import type { PromoCode, PromoCodeInput } from './promo-codes'

/** A company that asked for Day's catalogue, as Day's staff sees it: its site and its flats, nothing of its guests. */
export interface DayHost {
  company_id: string
  company_name: string
  site_title: string
  site_slug: string
  /** Active flats: what the company would put in the catalogue. */
  flats: number
  state: 'pending' | 'approved' | 'refused'
  note: string | null
  /** When the state last changed. */
  at: string | null
}

export async function listDayHosts(): Promise<DayHost[]> {
  const res = await apiClient.get<DayHost[]>('/day/hosts')
  return res.data
}

export async function approveDayHost(companyId: string): Promise<void> {
  await apiClient.post(`/day/hosts/${companyId}/approve`)
}

/** Refuses a request, or hides an approved company: the note is what the host reads on «Сайт». */
export async function refuseDayHost(companyId: string, note: string): Promise<void> {
  await apiClient.post(`/day/hosts/${companyId}/refuse`, { note })
}

/** A code Day's staff made: it holds at every host who agreed to it. `uses` counts its bookings at all of them. */
export interface DayPromoCode extends PromoCode {
  /** Hosts that take part now. */
  hosts: number
}

/** A host that took part: the name, the address of its site and the number of its bookings. Nothing of the money or the guests. */
export interface DayPromoParticipant {
  company_id: string
  company_name: string
  site_slug: string | null
  uses: number
}

export interface DayPromoCodeDetail extends DayPromoCode {
  participants: DayPromoParticipant[]
}

export async function listDayPromoCodes(): Promise<DayPromoCode[]> {
  const res = await apiClient.get<DayPromoCode[]>('/day/promo-codes')
  return res.data
}

export async function getDayPromoCode(id: string): Promise<DayPromoCodeDetail> {
  const res = await apiClient.get<DayPromoCodeDetail>(`/day/promo-codes/${id}`)
  return res.data
}

export async function createDayPromoCode(data: PromoCodeInput): Promise<DayPromoCode> {
  const res = await apiClient.post<DayPromoCode>('/day/promo-codes', data)
  return res.data
}

/** The conditions of a Day code never change: it is only switched off and on. */
export async function setDayPromoCodeActive(id: string, isActive: boolean): Promise<DayPromoCode> {
  const res = await apiClient.patch<DayPromoCode>(`/day/promo-codes/${id}`, { is_active: isActive })
  return res.data
}
