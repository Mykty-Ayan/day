import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { useGuestBot } from '../../hooks/useAnnouncements'
import type { Problem } from '../../lib/announcements'

const LINK = 'font-semibold underline underline-offset-2'

/** Why a step failed, in a sentence that says what to do; some carry the way to do it (the bot, the settings). */
export default function AnnouncementProblem({ problem }: { problem: Problem }) {
  const { t } = useTranslation()
  const bot = useGuestBot()
  const base = 'admin.announcements'
  const text = t(`${base}.errors.${problem.code}`, { count: problem.over ?? 0 })

  return (
    <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">
      {text}
      {problem.code === 'start_guest_bot' && bot.data && (
        <>
          {' '}
          <a href={`https://t.me/${bot.data}`} target="_blank" rel="noopener noreferrer" className={LINK}>
            {t(`${base}.errorLinkBot`)}
          </a>
        </>
      )}
      {(problem.code === 'link_telegram' || problem.code === 'two_factor_required') && (
        <>
          {' '}
          <Link to="/settings" className={LINK}>
            {t(`${base}.errorLinkSettings`)}
          </Link>
        </>
      )}
    </p>
  )
}
