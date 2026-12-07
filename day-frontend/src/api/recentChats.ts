import apiClient from './client'

/** Someone who wrote to the company's WhatsApp lately, as the CRM reported it. */
export interface RecentChat {
  /** "+77004021833". */
  phone: string
  /** The name in WhatsApp, if there is one. */
  name: string | null
  /** The guest's last message, at most 100 characters. */
  last_message: string | null
  last_message_at: string
  /** The guest already kept under this number, and their stays (not cancelled). */
  guest_id: string | null
  bookings_count: number
}

/** The last 30 days, freshest first. */
export async function listRecentChats(limit = 20): Promise<RecentChat[]> {
  const res = await apiClient.get<RecentChat[]>('/recent-chats', { params: { limit } })
  return res.data
}
