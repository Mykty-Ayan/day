import { useEffect } from 'react'
import { createRootRoute, Outlet, Link, useRouterState, redirect } from '@tanstack/react-router'
import { LogOut } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import CreateMenu from '../components/layout/CreateMenu'
import GlobalSearch from '../components/layout/GlobalSearch'
import MobileShell from '../components/layout/MobileShell'
import SectionTabs from '../components/layout/SectionTabs'
import ToastContainer from '../components/ui/Toast'
import { useCurrentUser, useLogout } from '../hooks/useAuth'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useStylesheet } from '../hooks/useStylesheet'
import { AI_IMPORT_ENABLED } from '../lib/features'
import { isCompanyPath } from '../lib/guest-links'
import { activeNav, navSections, type NavSection } from '../lib/navigation'

const PUBLIC_ROUTES = ['/login', '/register', '/forgot-password']
const CLEANER_ROUTE_PREFIX = '/cleaner'
// The Mini App authenticates itself from Telegram's signed initData, so it must
// not be bounced to /login before it has had the chance.
const MINIAPP_ROUTE = '/tma'
// Guest pages, opened by a link, nobody signs in: a personal link and the guest's own booking.
// A company's site and its flats' pages are guest pages too, at /<the company's address>.
const GUEST_PAGE_PREFIXES = ['/o/', '/g/']
// Day's common catalogue of flats: a guest page with no code of its own. It is Day's first page
// too: at `/` the index route sends a signed-in user on to the cabinet before anything shows.
// Day's page for hosts (/host) is open to anyone in the same way.
const CATALOG_ROUTES = ['/catalog', '/', '/host']
const isGuestPage = (pathname: string) =>
  CATALOG_ROUTES.includes(pathname) ||
  GUEST_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
  isCompanyPath(pathname)
const APP_FONT = 'https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&display=swap'

export const Route = createRootRoute({
  beforeLoad: ({ location }) => {
    if (location.pathname === MINIAPP_ROUTE) return
    // Before the token: a guest's browser may refuse storage, and reading it throws.
    if (isGuestPage(location.pathname)) return
    const token = localStorage.getItem('access_token')
    if (!token && !PUBLIC_ROUTES.includes(location.pathname)) {
      throw redirect({ to: '/login' })
    }
  },
  component: RootLayout,
})

function RootLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })

  if (PUBLIC_ROUTES.includes(pathname) || isGuestPage(pathname)) {
    return (
      <>
        <Outlet />
        <ToastContainer />
      </>
    )
  }

  if (pathname === MINIAPP_ROUTE) {
    return (
      <>
        <Outlet />
        <ToastContainer />
      </>
    )
  }

  if (pathname === CLEANER_ROUTE_PREFIX || pathname.startsWith(`${CLEANER_ROUTE_PREFIX}/`)) {
    return (
      <>
        <Outlet />
        <ToastContainer />
      </>
    )
  }

  return <AuthenticatedLayout />
}

function AuthenticatedLayout() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { data: user } = useCurrentUser()
  const logout = useLogout()
  const isMobileShell = useIsMobileShell()
  const isOwner = user?.role === 'owner'
  const sections = navSections(user?.role, AI_IMPORT_ENABLED)
  const active = activeNav(sections, pathname)
  useStylesheet(APP_FONT)
  // On the body: menus and toasts render outside the shell.
  useEffect(() => {
    document.body.classList.add('font-app')
    return () => document.body.classList.remove('font-app')
  }, [])

  if (isMobileShell) {
    return (
      <>
        <MobileShell key={pathname} pathname={pathname} sections={sections} userEmail={user?.email} isOwner={isOwner} onLogout={logout}>
          <Outlet />
        </MobileShell>
        <ToastContainer />
      </>
    )
  }

  return (
    <div className="flex min-h-screen bg-surface-page text-ink">
      {/* A tablet has the menu as icons only, their names for a screen reader; a laptop, as words too. */}
      <aside className="sticky top-0 flex h-screen w-16 shrink-0 flex-col border-r border-line bg-surface-card px-2 py-3 lg:w-52 lg:px-3">
        <Link to="/bookings/today" className="py-2 text-center text-sm font-bold text-ink lg:px-3 lg:text-start">
          Day
        </Link>
        <nav className="mt-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {sections.filter((section) => !section.foot).map((section) => (
            <SideLink key={section.to} section={section} isActive={active?.section === section} />
          ))}
          <div className="mt-auto pt-2">
            {sections.filter((section) => section.foot).map((section) => (
              <SideLink key={section.to} section={section} isActive={active?.section === section} />
            ))}
          </div>
        </nav>
        <div className="mt-2 flex items-center justify-center gap-2 border-t border-line pt-3 lg:justify-start lg:px-3">
          {user && (
            <span className="hidden min-w-0 flex-1 truncate text-xs text-ink-muted lg:block" title={user.email}>{user.email}</span>
          )}
          <button
            onClick={logout}
            aria-label={t('common.logout')}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center text-ink-muted transition-colors hover:text-ink lg:ml-auto lg:min-h-0 lg:min-w-0"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-[57px] items-center gap-4 border-b border-line bg-surface-card px-4 py-2 lg:px-6">
          {active && <SectionTabs section={active.section} activeTo={active.to} />}
          <div className="ml-auto flex items-center gap-3">
            <GlobalSearch />
            <CreateMenu isOwner={isOwner} />
          </div>
        </header>
        <main className="flex flex-1 flex-col">
          <Outlet />
        </main>
      </div>
      <ToastContainer />
    </div>
  )
}

function SideLink({ section, isActive }: { section: NavSection; isActive: boolean }) {
  const { t } = useTranslation()
  const Icon = section.icon

  return (
    <Link
      to={section.to}
      // Link marks itself «page» on any address under its own; the section is «true» there.
      activeOptions={{ exact: true }}
      aria-current={isActive ? 'true' : undefined}
      title={t(section.labelKey)}
      className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg text-xs font-bold transition-colors lg:min-h-0 lg:justify-start lg:px-3 lg:py-2 ${
        isActive ? 'bg-accent-soft text-accent-ink' : 'text-ink-muted hover:bg-surface-page hover:text-ink'
      }`}
    >
      <Icon className="h-5 w-5 lg:h-4 lg:w-4" />
      <span className="sr-only lg:not-sr-only">{t(section.labelKey)}</span>
    </Link>
  )
}

// A phone has the phone's shell; a tablet (768–1023px) the side menu, as icons.
function useIsMobileShell(): boolean {
  return useMediaQuery('(max-width: 767px)')
}
