import apiClient from './client'

export type AnnouncementStatus = 'draft' | 'sending' | 'sent'
export type ButtonKind = 'none' | 'catalog' | 'host'

/** A row of the list: the numbers are what the delivery has done so far. Dates are UTC without a zone. */
export interface AnnouncementItem {
  id: string
  /** The first line of the text. */
  title: string
  status: AnnouncementStatus
  tested_at: string | null
  created_at: string
  sent_at: string | null
  recipients: number
  sent: number
  waiting: number
  failed: number
}

export interface Announcement extends AnnouncementItem {
  text: string
  /** Signed for an hour. */
  photo_url: string | null
  button_kind: ButtonKind
  button_label: string | null
  host_company_id: string | null
  promo_code_id: string | null
  /** Only a draft: how many guests would get it now. */
  audience: number | null
  /** What the text takes of Telegram's limit (the footer kept free) and the limit itself. */
  length: number
  limit: number
}

export interface AnnouncementBody {
  text: string
  button_kind: ButtonKind
  button_label: string | null
  host_company_id: string | null
  promo_code_id: string | null
}

export interface HostTarget {
  company_id: string
  title: string
  slug: string
  promo_codes: { id: string; code: string; discount_percent: string | null; discount_fixed: string | null }[]
}

export type DayCode = HostTarget['promo_codes'][number]

const BASE = '/day/announcements'

export const listAnnouncements = async () => (await apiClient.get<AnnouncementItem[]>(BASE)).data
export const getAnnouncement = async (id: string) => (await apiClient.get<Announcement>(`${BASE}/${id}`)).data
export const listTargets = async () => (await apiClient.get<HostTarget[]>(`${BASE}/targets`)).data
export const listDayCodes = async () => (await apiClient.get<DayCode[]>(`${BASE}/day-codes`)).data
export const createAnnouncement = async (body: AnnouncementBody) => (await apiClient.post<Announcement>(BASE, body)).data
export const changeAnnouncement = async (id: string, body: AnnouncementBody) =>
  (await apiClient.patch<Announcement>(`${BASE}/${id}`, body)).data
export const deleteAnnouncement = async (id: string) => void (await apiClient.delete(`${BASE}/${id}`))
export const testAnnouncement = async (id: string) => (await apiClient.post<Announcement>(`${BASE}/${id}/test`)).data
export const sendAnnouncement = async (id: string, expected: number) =>
  (await apiClient.post<Announcement>(`${BASE}/${id}/send`, { expected })).data

export async function putAnnouncementPhoto(id: string, file: File) {
  const body = new FormData()
  body.append('file', file)
  // The client's default JSON header would turn the form into JSON: the type is named, the browser adds the boundary.
  return (await apiClient.put<Announcement>(`${BASE}/${id}/photo`, body, { headers: { 'Content-Type': 'multipart/form-data' } })).data
}

export const removeAnnouncementPhoto = async (id: string) => (await apiClient.delete<Announcement>(`${BASE}/${id}/photo`)).data
