import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Copy, KeyRound, MessageCircle, Plus, Send, ShieldAlert, UserPlus, Users, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { intlLocale } from '../miniapp/format'
import Button from '../../components/ui/Button'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import Spinner from '../../components/ui/Spinner'
import { showToast } from '../../components/ui/Toast'
import { errorText } from '../miniapp/errors'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select'
import { Checkbox } from '../../components/ui/checkbox'
import { useCurrentUser } from '../../hooks/useAuth'
import {
  useChannels,
  useDisconnectChannel,
  useRegisterWhatsApp,
  useTelegramLinkCode,
} from '../../hooks/useChannels'
import {
  useApiKeyScopes,
  useApiKeys,
  useCreateApiKey,
  useCreateTeamMember,
  useDeactivateTeamMember,
  useRevokeApiKey,
  useTeam,
  useUpdateTeamMember,
} from '../../hooks/useTeam'
import type { CreatedApiKey, TeamMember, UserRole } from '../../api/team'
import { formatPhone, phoneE164, typedPhone } from '../../lib/phone'

const ASSIGNABLE_ROLES: UserRole[] = ['manager', 'cleaner']

const ROLE_TONE: Record<UserRole, string> = {
  owner: 'bg-accent-soft text-accent-ink',
  manager: 'bg-accent-soft text-accent-ink border border-accent/30',
  cleaner: 'bg-success-soft text-success border border-success/30',
}

function formatDate(value: string | null, language: string): string {
  if (!value) return '—'
  return new Date(value).toLocaleDateString(intlLocale(language), {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export default function TeamPage() {
  const { t, i18n } = useTranslation()
  const { data: currentUser, isLoading: isUserLoading } = useCurrentUser()
  const isOwner = currentUser?.role === 'owner'

  const { data: team = [], isLoading: isTeamLoading, isError: isTeamError } = useTeam(isOwner)
  const { data: apiKeys = [], isLoading: areKeysLoading } = useApiKeys(isOwner)
  const { data: scopes = [] } = useApiKeyScopes(isOwner)

  const createMember = useCreateTeamMember()
  const updateMember = useUpdateTeamMember()
  const deactivateMember = useDeactivateTeamMember()
  const createKey = useCreateApiKey()
  const revokeKey = useRevokeApiKey()

  const { data: channels = [] } = useChannels(isOwner)
  const requestTelegramCode = useTelegramLinkCode()
  const registerWhatsApp = useRegisterWhatsApp()
  const disconnectChannel = useDisconnectChannel()

  const [showMemberForm, setShowMemberForm] = useState(false)
  const [memberForm, setMemberForm] = useState({
    email: '',
    password: '',
    full_name: '',
    phone: '',
    role: 'cleaner' as UserRole,
  })
  const [memberToDeactivate, setMemberToDeactivate] = useState<TeamMember | null>(null)

  const [showKeyForm, setShowKeyForm] = useState(false)
  const [keyName, setKeyName] = useState('')
  const [keyScopes, setKeyScopes] = useState<string[]>([])
  // Shown once, right after creation — the secret cannot be retrieved again.
  const [issuedKey, setIssuedKey] = useState<CreatedApiKey | null>(null)
  const [keyToRevoke, setKeyToRevoke] = useState<{ id: string; name: string } | null>(null)

  const [telegramCode, setTelegramCode] = useState<string | null>(null)
  // A code for one member: their chat is linked with their own rights.
  const [memberCode, setMemberCode] = useState<{ userId: string; code: string } | null>(null)
  const [whatsappChannelId, setWhatsappChannelId] = useState('')

  const sortedTeam = useMemo(
    () => [...team].sort((a, b) => Number(b.is_active) - Number(a.is_active)),
    [team],
  )

  if (isUserLoading) return <Spinner />

  if (!isOwner) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 px-4 py-20 text-center">
        <ShieldAlert className="h-8 w-8 text-ink-muted/60" />
        <p className="text-sm text-ink-muted">{t('team.ownerOnly')}</p>
      </div>
    )
  }

  async function submitMember() {
    if (!memberForm.email.trim() || memberForm.password.length < 8) {
      showToast('error', t('team.validation.emailAndPassword'))
      return
    }
    try {
      await createMember.mutateAsync({
        email: memberForm.email.trim(),
        password: memberForm.password,
        role: memberForm.role,
        full_name: memberForm.full_name.trim(),
        phone: phoneE164(memberForm.phone) || null,
      })
      setMemberForm({ email: '', password: '', full_name: '', phone: '', role: 'cleaner' })
      setShowMemberForm(false)
      showToast('success', t('team.memberCreated'))
    } catch (error) {
      const detail = (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
      showToast('error', detail || t('team.memberFailed'))
    }
  }

  async function submitKey() {
    if (!keyName.trim() || keyScopes.length === 0) {
      showToast('error', t('team.validation.nameAndScopes'))
      return
    }
    try {
      const created = await createKey.mutateAsync({ name: keyName.trim(), scopes: keyScopes })
      setIssuedKey(created)
      setKeyName('')
      setKeyScopes([])
      setShowKeyForm(false)
    } catch (error) {
      const detail = (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
      showToast('error', detail || t('team.keyFailed'))
    }
  }

  async function copyKey(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      showToast('success', t('team.keyCopied'))
    } catch {
      showToast('error', t('team.keyCopyFailed'))
    }
  }

  async function requestCode() {
    try {
      const issued = await requestTelegramCode.mutateAsync(undefined)
      setTelegramCode(issued.code)
    } catch (error) {
      const detail = (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
      showToast('error', detail || t('channels.codeFailed'))
    }
  }

  async function requestMemberCode(member: TeamMember) {
    try {
      const issued = await requestTelegramCode.mutateAsync(member.id)
      setMemberCode({ userId: member.id, code: issued.code })
    } catch (error) {
      const detail = (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
      showToast('error', detail || t('channels.codeFailed'))
    }
  }

  async function submitWhatsApp() {
    if (!whatsappChannelId.trim()) {
      showToast('error', t('channels.channelIdRequired'))
      return
    }
    try {
      await registerWhatsApp.mutateAsync(whatsappChannelId.trim())
      setWhatsappChannelId('')
      showToast('success', t('channels.whatsappConnected'))
    } catch (error) {
      const detail = (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
      showToast('error', detail || t('channels.whatsappFailed'))
    }
  }

  function toggleScope(scope: string) {
    setKeyScopes((current) =>
      current.includes(scope) ? current.filter((s) => s !== scope) : [...current, scope],
    )
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-4 sm:px-6 sm:py-6">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="space-y-6"
      >
        <h1 className="text-xl font-bold text-ink">{t('team.title')}</h1>

        {/* ---------- team ---------- */}
        <section className="rounded-xl border border-line bg-surface-card p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 shrink-0 text-ink-muted" />
              <div>
                <h2 className="text-sm font-bold text-ink">{t('team.members')}</h2>
                <p className="text-xs text-ink-muted">{t('team.membersDescription')}</p>
              </div>
            </div>
            <Button variant="secondary" onClick={() => setShowMemberForm((open) => !open)}>
              {showMemberForm ? <X className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
              {showMemberForm ? t('common.cancel') : t('team.addMember')}
            </Button>
          </div>

          {showMemberForm && (
            <div className="mb-4 space-y-3 rounded-xl bg-surface-page p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="member-email" className="mb-1.5 block text-xs font-bold text-ink-muted">
                    {t('team.email')}
                  </label>
                  <input
                    id="member-email"
                    type="email"
                    value={memberForm.email}
                    onChange={(e) => setMemberForm((f) => ({ ...f, email: e.target.value }))}
                    className="w-full rounded-xl border border-line-field bg-surface-card p-3 text-sm outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label htmlFor="member-password" className="mb-1.5 block text-xs font-bold text-ink-muted">
                    {t('team.password')}
                  </label>
                  <input
                    id="member-password"
                    type="text"
                    autoComplete="new-password"
                    value={memberForm.password}
                    onChange={(e) => setMemberForm((f) => ({ ...f, password: e.target.value }))}
                    placeholder={t('team.passwordHint')}
                    className="w-full rounded-xl border border-line-field bg-surface-card p-3 text-sm outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label htmlFor="member-name" className="mb-1.5 block text-xs font-bold text-ink-muted">
                    {t('team.fullName')}
                  </label>
                  <input
                    id="member-name"
                    type="text"
                    value={memberForm.full_name}
                    onChange={(e) => setMemberForm((f) => ({ ...f, full_name: e.target.value }))}
                    className="w-full rounded-xl border border-line-field bg-surface-card p-3 text-sm outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label htmlFor="member-phone" className="mb-1.5 block text-xs font-bold text-ink-muted">
                    {t('team.phone')}
                  </label>
                  <input
                    id="member-phone"
                    type="tel"
                    value={memberForm.phone}
                    onChange={(e) => {
                      const phone = typedPhone(e)
                      setMemberForm((f) => ({ ...f, phone }))
                    }}
                    onBlur={() => setMemberForm((f) => ({ ...f, phone: formatPhone(f.phone) }))}
                    className="w-full rounded-xl border border-line-field bg-surface-card p-3 text-sm outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="member-role" className="mb-1.5 block text-xs font-bold text-ink-muted">
                  {t('team.role')}
                </label>
                <Select
                  value={memberForm.role}
                  onValueChange={(value) => setMemberForm((f) => ({ ...f, role: value as UserRole }))}
                >
                  <SelectTrigger id="member-role" className="bg-surface-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ASSIGNABLE_ROLES.map((role) => (
                      <SelectItem key={role} value={role}>
                        {t(`team.roles.${role}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="mt-1.5 text-xs text-ink-muted">{t(`team.roleHints.${memberForm.role}`)}</p>
              </div>

              <Button onClick={submitMember} disabled={createMember.isPending}>
                <Plus className="h-4 w-4" />
                {t('team.createMember')}
              </Button>
            </div>
          )}

          {isTeamLoading ? (
            <Spinner />
          ) : isTeamError ? (
            <p className="py-6 text-center text-sm text-ink-muted">{t('common.errorLoading')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {sortedTeam.map((member) => (
                <li key={member.id} className="flex flex-wrap items-center gap-3 py-3">
                  {/* Room for the name: on a phone the buttons wrap below it instead. */}
                  <div className="min-w-[10rem] flex-1">
                    <p className="break-words text-sm font-semibold text-ink">
                      {member.full_name || member.email}
                    </p>
                    <p className="break-all text-xs text-ink-muted">{member.email}</p>
                  </div>
                  <span className={`rounded-md px-2 py-1 text-[11px] font-bold ${ROLE_TONE[member.role]}`}>
                    {t(`team.roles.${member.role}`)}
                  </span>
                  {member.is_active && member.role !== 'owner' && (
                    <button
                      type="button"
                      onClick={() => requestMemberCode(member)}
                      disabled={requestTelegramCode.isPending}
                      className="flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold text-ink-muted transition-colors hover:bg-surface-page disabled:opacity-40"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {t('team.telegramCode')}
                    </button>
                  )}
                  {member.is_active ? (
                    member.role !== 'owner' && (
                      <button
                        type="button"
                        onClick={() => setMemberToDeactivate(member)}
                        className="min-h-[44px] rounded-lg px-3 text-xs font-bold text-danger transition-colors hover:bg-danger/10"
                      >
                        {t('team.deactivate')}
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        updateMember.mutate(
                          { userId: member.id, data: { is_active: true } },
                          { onError: (error) => showToast('error', errorText(error, t('team.reactivateFailed'), t)) },
                        )
                      }
                      disabled={updateMember.isPending}
                      className="min-h-[44px] rounded-lg px-3 text-xs font-bold text-ink-muted transition-colors hover:bg-surface-page disabled:opacity-40"
                    >
                      {t('team.reactivate')}
                    </button>
                  )}
                  {memberCode?.userId === member.id && (
                    <div className="basis-full rounded-lg border border-line bg-surface-page p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="flex-1 text-base font-bold tracking-widest text-ink">
                          /start {memberCode.code}
                        </code>
                        <Button variant="secondary" onClick={() => copyKey(`/start ${memberCode.code}`)}>
                          <Copy className="h-4 w-4" />
                          {t('team.copy')}
                        </Button>
                      </div>
                      <p className="mt-2 text-xs text-ink-muted">
                        {t('team.telegramCodeHint', { role: t(`team.roles.${member.role}`) })}
                      </p>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ---------- bots ---------- */}
        <section className="rounded-xl border border-line bg-surface-card p-5">
          <div className="mb-4 flex items-center gap-2">
            <MessageCircle className="h-4 w-4 shrink-0 text-ink-muted" />
            <div>
              <h2 className="text-sm font-bold text-ink">{t('channels.title')}</h2>
              <p className="text-xs text-ink-muted">{t('channels.description')}</p>
            </div>
          </div>

          <div className="space-y-4">
            {/* Telegram */}
            <div className="rounded-xl bg-surface-page p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Send className="h-4 w-4 shrink-0 text-ink-muted" />
                  <span className="text-sm font-semibold text-ink">
                    {t('channels.telegram')}
                  </span>
                </div>
                <Button
                  variant="secondary"
                  onClick={requestCode}
                  disabled={requestTelegramCode.isPending}
                >
                  {t('channels.getCode')}
                </Button>
              </div>
              <p className="mt-2 text-xs text-ink-muted">{t('channels.telegramHint')}</p>

              {telegramCode && (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-card p-3">
                  <code className="flex-1 text-base font-bold tracking-widest text-ink">
                    /start {telegramCode}
                  </code>
                  <Button variant="secondary" onClick={() => copyKey(`/start ${telegramCode}`)}>
                    <Copy className="h-4 w-4" />
                    {t('team.copy')}
                  </Button>
                </div>
              )}
            </div>

            {/* WhatsApp */}
            <div className="rounded-xl bg-surface-page p-4">
              <div className="flex items-center gap-2">
                <MessageCircle className="h-4 w-4 shrink-0 text-ink-muted" />
                <span className="text-sm font-semibold text-ink">
                  {t('channels.whatsapp')}
                </span>
              </div>
              <p className="mt-2 text-xs text-ink-muted">{t('channels.whatsappHint')}</p>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div className="min-w-[200px] flex-1">
                  <label
                    htmlFor="whapi-channel"
                    className="mb-1.5 block text-xs font-bold text-ink-muted"
                  >
                    {t('channels.channelId')}
                  </label>
                  <input
                    id="whapi-channel"
                    type="text"
                    value={whatsappChannelId}
                    onChange={(e) => setWhatsappChannelId(e.target.value)}
                    placeholder="ABCDEF-1234"
                    className="w-full rounded-xl border border-line-field bg-surface-card p-3 text-sm outline-none focus:border-accent"
                  />
                </div>
                <Button onClick={submitWhatsApp} disabled={registerWhatsApp.isPending}>
                  {t('channels.connect')}
                </Button>
              </div>
            </div>

            {/* Connected */}
            {channels.length > 0 && (
              <ul className="divide-y divide-line">
                {channels.map((channel) => (
                  <li key={channel.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">
                        {t(`channels.${channel.channel}`)}
                        {channel.display_name ? ` · ${channel.display_name}` : ''}
                      </p>
                      <p className="truncate text-xs text-ink-muted">
                        <code>{channel.external_id}</code>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        disconnectChannel.mutate(channel.id, {
                          // 409: this chat receives someone's sign-in codes.
                          onError: (error) =>
                            showToast(
                              'error',
                              (error as { response?: { status?: number } }).response?.status === 409
                                ? t('channels.strandsTwoFactor')
                                : t('channels.disconnectFailed'),
                            ),
                        })
                      }
                      className="min-h-[44px] rounded-lg px-3 text-xs font-bold text-danger transition-colors hover:bg-danger/10"
                    >
                      {t('channels.disconnect')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* ---------- service keys ---------- */}
        <section className="rounded-xl border border-line bg-surface-card p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 shrink-0 text-ink-muted" />
              <div>
                <h2 className="text-sm font-bold text-ink">{t('team.apiKeys')}</h2>
                <p className="text-xs text-ink-muted">{t('team.apiKeysDescription')}</p>
              </div>
            </div>
            <Button variant="secondary" onClick={() => setShowKeyForm((open) => !open)}>
              {showKeyForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {showKeyForm ? t('common.cancel') : t('team.addKey')}
            </Button>
          </div>

          {issuedKey && (
            <div className="mb-4 rounded-xl border border-warning/30 bg-warning-soft p-4">
              <p className="text-xs font-bold text-warning">
                {t('team.keyShownOnce')}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-surface-card px-3 py-2 text-xs text-ink">
                  {issuedKey.key}
                </code>
                <Button variant="secondary" onClick={() => copyKey(issuedKey.key)}>
                  <Copy className="h-4 w-4" />
                  {t('team.copy')}
                </Button>
              </div>
              <button
                type="button"
                onClick={() => setIssuedKey(null)}
                className="mt-2 min-h-[44px] text-xs font-bold text-warning underline"
              >
                {t('team.keyStored')}
              </button>
            </div>
          )}

          {showKeyForm && (
            <div className="mb-4 space-y-3 rounded-xl bg-surface-page p-4">
              <div>
                <label htmlFor="key-name" className="mb-1.5 block text-xs font-bold text-ink-muted">
                  {t('team.keyName')}
                </label>
                <input
                  id="key-name"
                  type="text"
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder={t('team.keyNamePlaceholder')}
                  className="w-full rounded-xl border border-line-field bg-surface-card p-3 text-sm outline-none focus:border-accent"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink-muted">{t('team.scopes')}</span>
                  {scopes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setKeyScopes(keyScopes.length === scopes.length ? [] : [...scopes])}
                      className="min-h-[44px] rounded-lg px-2 text-xs font-semibold text-ink hover:bg-surface-page"
                    >
                      {keyScopes.length === scopes.length ? t('team.scopesNone') : t('team.scopesAll')}
                    </button>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {scopes.map((scope) => (
                    <label
                      key={scope}
                      className="flex min-h-[44px] items-center gap-2 rounded-lg bg-surface-card px-3 py-2 text-xs font-medium text-ink"
                    >
                      <Checkbox
                        checked={keyScopes.includes(scope)}
                        onCheckedChange={() => toggleScope(scope)}
                      />
                      <code>{scope}</code>
                    </label>
                  ))}
                </div>
              </div>

              <Button onClick={submitKey} disabled={createKey.isPending}>
                <KeyRound className="h-4 w-4" />
                {t('team.createKey')}
              </Button>
            </div>
          )}

          {areKeysLoading ? (
            <Spinner />
          ) : apiKeys.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-muted">{t('team.noKeys')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {apiKeys.map((key) => (
                <li key={key.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{key.name}</p>
                    <p className="truncate text-xs text-ink-muted">
                      <code>{key.key_hint}…</code> · {t('team.scopesCount', { count: key.scopes.length })} ·{' '}
                      {t('team.lastUsed')}: {formatDate(key.last_used_at, i18n.language)}
                    </p>
                  </div>
                  {key.is_active ? (
                    <button
                      type="button"
                      onClick={() => setKeyToRevoke({ id: key.id, name: key.name })}
                      className="min-h-[44px] rounded-lg px-3 text-xs font-bold text-danger transition-colors hover:bg-danger/10"
                    >
                      {t('team.revoke')}
                    </button>
                  ) : (
                    <span className="rounded-md bg-surface-page px-2 py-1 text-[11px] font-bold text-ink-muted">
                      {t('team.revoked')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </motion.div>

      <ConfirmDialog
        open={memberToDeactivate !== null}
        title={t('team.deactivateTitle')}
        message={t('team.deactivateMessage', {
          name: memberToDeactivate?.full_name || memberToDeactivate?.email || '',
        })}
        confirmLabel={t('team.deactivate')}
        onConfirm={async () => {
          if (!memberToDeactivate) return
          try {
            await deactivateMember.mutateAsync(memberToDeactivate.id)
            setMemberToDeactivate(null)
            showToast('success', t('team.memberDeactivated'))
          } catch (error) {
            showToast('error', errorText(error, t('team.deactivateFailed'), t))
          }
        }}
        onCancel={() => setMemberToDeactivate(null)}
        loading={deactivateMember.isPending}
      />

      <ConfirmDialog
        open={keyToRevoke !== null}
        title={t('team.revokeTitle')}
        message={t('team.revokeMessage', { name: keyToRevoke?.name ?? '' })}
        confirmLabel={t('team.revoke')}
        onConfirm={async () => {
          if (!keyToRevoke) return
          try {
            await revokeKey.mutateAsync(keyToRevoke.id)
            setKeyToRevoke(null)
            showToast('success', t('team.keyRevoked'))
          } catch (error) {
            showToast('error', errorText(error, t('team.revokeFailed'), t))
          }
        }}
        onCancel={() => setKeyToRevoke(null)}
        loading={revokeKey.isPending}
      />
    </div>
  )
}
