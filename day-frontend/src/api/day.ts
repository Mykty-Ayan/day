import apiClient from './client'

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
