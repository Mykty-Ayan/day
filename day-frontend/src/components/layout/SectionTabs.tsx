import { Link, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { NavSection } from '../../lib/navigation'

export default function SectionTabs({ section, activeTo }: { section: NavSection; activeTo: string }) {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })

  // A section with one page, for this role, has nothing to switch between.
  if (section.children.length < 2) return null

  return (
    <nav aria-label={t(section.labelKey)} className="flex min-w-0 items-center gap-1 overflow-x-auto">
      {section.children.map(({ to, labelKey }) => (
        <Link
          key={to}
          to={to}
          activeOptions={{ exact: true }}
          // «This page» only on the tab's own address: on /bookings/new the list is not the page
          // you are on. A page under it (a booking) still shows its tab lit, as its place.
          aria-current={to === activeTo && pathname === to ? 'page' : undefined}
          className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-bold transition-colors ${
            to === activeTo ? 'bg-accent-soft text-accent-ink' : 'text-ink-muted hover:bg-surface-page hover:text-ink'
          }`}
        >
          {t(labelKey)}
        </Link>
      ))}
    </nav>
  )
}
