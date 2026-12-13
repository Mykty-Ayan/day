import { motion } from 'framer-motion'
import { useState } from 'react'
import { Globe, Check, ChevronRight, Users, KeyRound, ShieldCheck, DoorOpen } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { showToast } from '../../components/ui/Toast'
import { useCurrentUser } from '../../hooks/useAuth'
import { changePassword, setTwoFactor } from '../../api/auth'
import { useQueryClient } from '@tanstack/react-query'
import { sessionGeneration, storeSession } from '../../api/client'
import Button from '../../components/ui/Button'
import { useSettings, useUpdateSettings } from '../../hooks/useSettings'
import MinibarCard from './MinibarCard'
import WeekendCard from './WeekendCard'
import LoadError from '../../components/ui/LoadError'

const LANGUAGES = [
  { code: 'ru', label: 'Русский', flag: 'RU' },
  { code: 'kz', label: 'Қазақша', flag: 'KZ' },
  { code: 'en', label: 'English', flag: 'EN' },
] as const

export default function SettingsPage() {
  const { t, i18n } = useTranslation()
  const { data: currentUser } = useCurrentUser()

  async function changeLanguage(lang: string) {
    await i18n.changeLanguage(lang)
    localStorage.setItem('language', lang)
    showToast('success', t('settings.saved'))
  }

  return (
    <div className="px-4 py-4 sm:px-6 sm:py-6 max-w-2xl mx-auto w-full">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        <h1 className="text-xl font-bold text-ink mb-6">{t('settings.title')}</h1>

        {/* Language */}
        <div className="bg-surface-card border border-line rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Globe className="w-4 h-4 text-ink-muted" />
            <div>
              <h2 className="text-sm font-bold text-ink">{t('settings.language')}</h2>
              <p className="text-xs text-ink-muted">{t('settings.languageDescription')}</p>
            </div>
          </div>

          <div className="space-y-2">
            {LANGUAGES.map((lang) => {
              const isActive = i18n.language === lang.code
              return (
                <motion.button
                  key={lang.code}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => changeLanguage(lang.code)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-colors text-left ${
                    isActive
                      ? 'border-accent bg-accent-soft'
                      : 'border-line hover:bg-surface-page'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="w-8 h-8 rounded-lg bg-surface-page flex shrink-0 items-center justify-center text-xs font-bold text-ink-muted">
                      {lang.flag}
                    </span>
                    <span className="min-w-0 break-words text-sm font-semibold leading-5 text-ink">
                      {lang.label}
                    </span>
                  </div>
                  {isActive && <Check className="w-4 h-4 shrink-0 text-ink" />}
                </motion.button>
              )
            })}
          </div>
        </div>

        <PasswordCard />
        <TwoFactorCard />
        {currentUser?.role === 'owner' && <GuestPageCard />}
        {currentUser?.role === 'owner' && <WeekendCard />}
        {currentUser?.role === 'owner' && <MinibarCard />}

        {/* Team and service keys live behind their own page — owner only. */}
        {currentUser?.role === 'owner' && (
          <Link
            to="/settings/team"
            className="mt-4 flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-line bg-surface-card p-5 transition-colors hover:bg-surface-page"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Users className="h-4 w-4 shrink-0 text-ink-muted" />
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-ink">{t('team.title')}</h2>
                <p className="text-xs text-ink-muted">{t('team.settingsHint')}</p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />
          </Link>
        )}
      </motion.div>
    </div>
  )
}

const MIN_PASSWORD_LENGTH = 8

function PasswordCard() {
  const { t } = useTranslation()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError('')
    if (next.length < MIN_PASSWORD_LENGTH) return setError(t('settings.password.tooShort'))
    if (next !== repeat) return setError(t('settings.password.mismatch'))
    setSaving(true)
    const startedIn = sessionGeneration()
    try {
      const tokens = await changePassword(current, next)
      // Signed out (or into another account) while this was on its way:
      // the answer must not bring the old account back.
      if (sessionGeneration() !== startedIn) return
      storeSession(tokens)
      setCurrent('')
      setNext('')
      setRepeat('')
      showToast('success', t('settings.password.changed'))
    } catch (err) {
      const detail = (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
      setError(detail === 'Current password is wrong' ? t('settings.password.wrongCurrent') : detail || t('settings.password.failed'))
    } finally {
      setSaving(false)
    }
  }

  const field = 'w-full rounded-xl border border-line px-3 py-2.5 text-sm focus:border-accent focus:outline-none'
  return (
    <form onSubmit={submit} className="mt-4 bg-surface-card border border-line rounded-xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <KeyRound className="w-4 h-4 text-ink-muted" />
        <div>
          <h2 className="text-sm font-bold text-ink">{t('settings.password.title')}</h2>
          <p className="text-xs text-ink-muted">{t('settings.password.description')}</p>
        </div>
      </div>
      <label className="block text-xs font-semibold text-ink">
        {t('settings.password.current')}
        <input id="current-password" type="password" autoComplete="current-password" required value={current}
          onChange={(e) => setCurrent(e.target.value)} className={`mt-1 ${field}`} />
      </label>
      <label className="block text-xs font-semibold text-ink">
        {t('settings.password.new')}
        <input id="new-password" type="password" autoComplete="new-password" required value={next}
          onChange={(e) => setNext(e.target.value)} className={`mt-1 ${field}`} />
      </label>
      <label className="block text-xs font-semibold text-ink">
        {t('settings.password.repeat')}
        <input id="repeat-password" type="password" autoComplete="new-password" required value={repeat}
          onChange={(e) => setRepeat(e.target.value)} className={`mt-1 ${field}`} />
      </label>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <Button type="submit" disabled={saving}>
        {t('settings.password.save')}
      </Button>
    </form>
  )
}

function TwoFactorCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: user } = useCurrentUser()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  if (!user) return null

  const enabled = user.two_factor_enabled
  async function toggle(event: React.FormEvent) {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      await setTwoFactor(!enabled, password)
      setPassword('')
      await queryClient.invalidateQueries({ queryKey: ['auth-user'] })
      showToast('success', t('auth.twoFactor.saved'))
    } catch (err) {
      const detail = (err as { response?: { data?: { detail?: unknown } } }).response?.data?.detail
      setError(detail === 'Password is wrong' ? t('auth.twoFactor.wrongPassword') : t('settings.password.failed'))
    } finally {
      setSaving(false)
    }
  }

  const blocked = !enabled && !user.telegram_linked
  return (
    <form onSubmit={toggle} className="mt-4 bg-surface-card border border-line rounded-xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-ink-muted" />
        <div>
          <h2 className="text-sm font-bold text-ink">{t('auth.twoFactor.cardTitle')}</h2>
          <p className="text-xs text-ink-muted">
            {enabled ? t('auth.twoFactor.cardOn') : t('auth.twoFactor.cardOff')}
          </p>
        </div>
      </div>
      {blocked ? (
        <p className="text-xs text-ink-muted">{t('auth.twoFactor.needTelegram')}</p>
      ) : (
        <>
          <label className="block text-xs font-semibold text-ink">
            {t('auth.twoFactor.password')}
            <input
              id="two-factor-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-line-field px-3 py-2.5 text-sm focus:border-accent focus:outline-none"
            />
          </label>
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <Button type="submit" disabled={saving}>
            {enabled ? t('auth.twoFactor.disable') : t('auth.twoFactor.enable')}
          </Button>
        </>
      )}
    </form>
  )
}

/** When the guest's page shows the door code and Wi-Fi: once paid, so many hours
 *  before check-in. The owner's, as the settings are. */
function GuestPageCard() {
  const { t } = useTranslation()
  const { data: settings, isSuccess: known, isError, refetch } = useSettings()
  const update = useUpdateSettings()
  const [daily, setDaily] = useState<string | null>(null)
  const [hourly, setHourly] = useState<string | null>(null)
  // Locked until the company's own hours are read: a guessed 24 and 1 would be saved over them.
  const shownDaily = daily ?? (known ? String(settings?.secrets_lead_hours_daily ?? 24) : '')
  const shownHourly = hourly ?? (known ? String(settings?.secrets_lead_hours_hourly ?? 1) : '')
  const valid = (v: string) => /^\d{1,3}$/.test(v) && Number(v) <= 168

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!known) return
    if (!valid(shownDaily) || !valid(shownHourly)) {
      showToast('error', t('settings.guestPage.invalid'))
      return
    }
    try {
      await update.mutateAsync({ secrets_lead_hours_daily: Number(shownDaily), secrets_lead_hours_hourly: Number(shownHourly) })
      setDaily(null)
      setHourly(null)
      showToast('success', t('settings.saved'))
    } catch {
      showToast('error', t('settings.guestPage.failed'))
    }
  }

  const input = 'mt-1.5 w-full rounded-xl border border-line bg-surface-page p-3 text-sm text-ink'
  return (
    <form onSubmit={save} className="mt-4 space-y-3 rounded-xl border border-line bg-surface-card p-5">
      <div className="flex items-center gap-2">
        <DoorOpen className="h-4 w-4 shrink-0 text-ink-muted" />
        <div>
          <h2 className="text-sm font-bold text-ink">{t('settings.guestPage.title')}</h2>
          <p className="text-xs text-ink-muted">{t('settings.guestPage.description')}</p>
        </div>
      </div>
      {isError && <LoadError message={t('settings.loadFailed')} onRetry={() => refetch()} />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-ink-muted">
          {t('settings.guestPage.daily')}
          <input id="lead-daily" inputMode="numeric" disabled={!known} value={shownDaily} onChange={(e) => setDaily(e.target.value)} className={input} />
 </label>
        <label className="text-xs font-semibold text-ink-muted">
          {t('settings.guestPage.hourly')}
          <input id="lead-hourly" inputMode="numeric" disabled={!known} value={shownHourly} onChange={(e) => setHourly(e.target.value)} className={input} />
 </label>
      </div>
      <Button type="submit" disabled={!known || update.isPending}>
        {t('settings.guestPage.save')}
      </Button>
    </form>
  )
}
