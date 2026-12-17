import { createFileRoute, redirect } from '@tanstack/react-router'

// Day's staff area starts at its first page; «Анонсы» takes this address when it comes.
export const Route = createFileRoute('/admin/')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/hosts', replace: true })
  },
})
