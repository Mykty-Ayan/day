import { useEffect } from 'react'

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
