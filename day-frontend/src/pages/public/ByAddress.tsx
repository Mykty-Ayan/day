import { Fragment, type ReactNode } from 'react'
import { useRouterState } from '@tanstack/react-router'

/** The page under it starts again when the address names another page: the catalogue, a company and a flat read
 *  their address once when they open, and a move inside the app between two addresses of one route would keep the
 *  first one's. Only the city counts of the search: the catalogue rewrites the rest as the guest searches. */
export function ByAddress({ children }: { children: ReactNode }) {
  const key = useRouterState({ select: (state) => `${state.location.pathname}?${new URLSearchParams(state.location.searchStr).get('city') ?? ''}` })
  return <Fragment key={key}>{children}</Fragment>
}
