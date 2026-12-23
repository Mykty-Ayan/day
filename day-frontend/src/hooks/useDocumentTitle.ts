import { useEffect } from 'react'

/** A guest page's title: in Russian the one the server gives a search too («Студия · Квартира посуточно в
 *  Алматы»), in another language its own name. */
export const searchTitle = (locale: string, russian: string | null | undefined, name: string | undefined) =>
  (locale.startsWith('ru') && russian) || name

/** The page's own name on its tab and bookmark, then Day; every page used to say «Day» alone. */
export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return
    const before = document.title
    document.title = `${title} · Day`
    return () => {
      document.title = before
    }
  }, [title])
}
