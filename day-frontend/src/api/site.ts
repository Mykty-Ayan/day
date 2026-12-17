import apiClient from './client'

/** The company's public site, /<slug>: the owner edits it, no release needed. */
export interface Site {
  slug: string
  title: string
  /** The big line on top of the site; the title then sits by the logo. */
  tagline: string | null
  about: string | null
  logo_url: string | null
  cover_url: string | null
  accent_color: string | null
  whatsapp: string | null
  instagram: string | null
  /** The owner's yes to Day's common catalogue of every company's flats. */
  in_catalog: boolean
  /** Day's answer to that yes, read only: the server ignores it in a save. */
  catalog_review?: 'none' | 'pending' | 'approved' | 'refused'
  catalog_review_note?: string | null
  updated_at?: string | null
}

export async function getSite(): Promise<Site | null> {
  const res = await apiClient.get<Site | null>('/site')
  return res.data
}

export async function saveSite(data: Site): Promise<Site> {
  const res = await apiClient.put<Site>('/site', data)
  return res.data
}
