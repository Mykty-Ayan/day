import { useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { CalendarCheck, Gift, Search, User } from 'lucide-react'
import { GuestLink } from './GuestLink'

const ICON = 'h-[22px] w-[22px]'

/** The guests' app's bar: «Найти», «Брони», «Друзьям», «Профиль». It stands on the catalogue, the city pages and the cabinet's
 *  own pages, and only in the app (the caller checks that). It floats over the page above the phone's home bar:
 *  the page under it keeps its own room (112px and the safe area). */
export function GuestTabBar() {
  const { t } = useTranslation()
  const path = useRouterState({ select: (state) => state.location.pathname })
  const here = path.startsWith('/me/profile')
    ? 'profile'
    : path.startsWith('/me/friends')
      ? 'friends'
      : path === '/me' || path.startsWith('/me/')
        ? 'bookings'
        : 'find'
  const tabs = [
    { key: 'find', href: '/', label: t('guest.tabFind'), icon: <Search className={ICON} aria-hidden /> },
    { key: 'bookings', href: '/me', label: t('guest.tabBookings'), icon: <CalendarCheck className={ICON} aria-hidden /> },
    { key: 'friends', href: '/me/friends', label: t('guest.tabFriends'), icon: <Gift className={ICON} aria-hidden /> },
    { key: 'profile', href: '/me/profile', label: t('guest.tabProfile'), icon: <User className={ICON} aria-hidden /> },
  ]
  return (
    <nav aria-label={t('guest.tabs')} className="pointer-events-none fixed inset-x-0 bottom-0 z-30">
      <div className="mx-auto flex max-w-[480px] px-2 pb-[calc(8px+env(safe-area-inset-bottom))]">
        <div className="pointer-events-auto flex h-[68px] w-full gap-1 rounded-[28px] bg-white p-1.5 shadow-[0_10px_30px_rgba(17,17,20,.12)]">
          {tabs.map(({ key, href, label, icon }) => (
            <GuestLink
              key={key}
              href={href}
              aria-current={key === here ? 'page' : undefined}
              className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-[3px] rounded-[22px] text-xs font-semibold leading-none ${key === here ? 'bg-[#111114] text-white' : 'text-[#6B6B74]'}`}
            >
              {icon}
              <span className="max-w-full truncate px-1">{label}</span>
            </GuestLink>
          ))}
        </div>
      </div>
    </nav>
  )
}
