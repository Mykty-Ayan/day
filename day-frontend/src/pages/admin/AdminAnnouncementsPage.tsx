import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useBlocker } from '@tanstack/react-router'
import { Camera, CheckCircle2, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Announcement, ButtonKind, DayCode, HostTarget } from '../../api/announcements'
import AnnouncementPreview from '../../components/admin/AnnouncementPreview'
import AnnouncementProblem from '../../components/admin/AnnouncementProblem'
import PastAnnouncements from '../../components/admin/PastAnnouncements'
import { TwoFactorRequired } from '../../components/admin/StaffAccess'
import { accessCode, STAFF_BUTTON, STAFF_PRIMARY } from '../../lib/staff-access'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import LoadError from '../../components/ui/LoadError'
import Spinner from '../../components/ui/Spinner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { showToast } from '../../components/ui/Toast'
import { useAnnouncement, useAnnouncementActions, useAnnouncements, useDayCodes, useTargets } from '../../hooks/useAnnouncements'
import {
  almatyClock,
  countedLength,
  firstLine,
  formOf,
  isNight,
  limitFor,
  normaliseText,
  overBy,
  problemOf,
  sameBody,
  toBody,
  withKind,
  type Problem,
} from '../../lib/announcements'

const BASE = 'admin.announcements'
const SECONDARY = `${STAFF_BUTTON} whitespace-nowrap border border-line bg-surface-card text-ink hover:bg-surface-page`
const FIELD = 'w-full rounded-xl border border-line-field bg-surface-card px-3 text-sm text-ink outline-none focus:border-accent'
const LABEL = 'text-xs font-semibold text-ink'
const HINT = 'text-xs text-ink-muted'
// A Select item cannot hold an empty value.
const NO_PROMO = 'none'

/** Day's staff write one message, try it on themselves and send it once to every guest who agreed to news.
 *  The page opens the newest draft, or an empty form: one draft is open at a time. */
export default function AdminAnnouncementsPage() {
  const { t } = useTranslation()
  const list = useAnnouncements()
  const targets = useTargets()
  const dayCodes = useDayCodes()
  // Which draft the form holds: decided once, from the first answer, then only by the staff member.
  const [open, setOpen] = useState<{ id: string | null; n: number } | undefined>()
  const [dirty, setDirty] = useState(false)
  const [switchTo, setSwitchTo] = useState<string | null>(null)
  if (open === undefined && list.isSuccess) setOpen({ id: list.data.find((a) => a.status === 'draft')?.id ?? null, n: 0 })
  const draft = useAnnouncement(open?.id ?? null)

  const leaving = useBlocker({ shouldBlockFn: () => dirty, enableBeforeUnload: () => dirty, withResolver: true })
  const denied = list.isError ? accessCode(list.error) : null

  function openDraft(id: string) {
    if (open?.id === id) return
    if (dirty) setSwitchTo(id)
    else {
      setOpen((o) => ({ id, n: (o?.n ?? 0) + 1 }))
    }
  }

  let body: ReactNode
  if (denied === 'two_factor_required') body = <TwoFactorRequired />
  else if (denied) {
    body = (
      <p role="alert" className="rounded-2xl border border-line bg-surface-card px-5 py-10 text-center text-sm text-ink">
        {t('admin.notAllowed')}
      </p>
    )
  } else if (list.isError || draft.isError || targets.isError || dayCodes.isError) {
    body = <LoadError message={t(`${BASE}.loadFailed`)} onRetry={() => (list.isError ? list : draft.isError ? draft : targets.isError ? targets : dayCodes).refetch()} />
  } else if (!list.isSuccess || open === undefined || (open.id !== null && !draft.isSuccess) || !targets.isSuccess || !dayCodes.isSuccess) {
    body = <Spinner />
  } else {
    body = (
      <>
        <Composer key={open.n} initial={open.id ? (draft.data ?? null) : null} targets={targets.data} dayCodes={dayCodes.data} onDirty={setDirty} />
        <PastAnnouncements items={list.data} onOpenDraft={openDraft} />
      </>
    )
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:px-6 sm:py-6">
      <h1 className="text-xl font-bold text-ink">{t(`${BASE}.title`)}</h1>
      <p className="mb-5 mt-1 max-w-2xl text-sm text-ink-muted">{t(`${BASE}.hint`)}</p>
      {body}

      <ConfirmDialog
        open={leaving.status === 'blocked' || switchTo !== null}
        title={t(`${BASE}.leaveTitle`)}
        message={t(`${BASE}.leaveText`)}
        confirmLabel={t(`${BASE}.leaveGo`)}
        cancelLabel={t(`${BASE}.leaveStay`)}
        onCancel={() => {
          setSwitchTo(null)
          if (leaving.status === 'blocked') leaving.reset()
        }}
        onConfirm={() => {
          if (leaving.status === 'blocked') leaving.proceed()
          else if (switchTo) {
            setOpen((o) => ({ id: switchTo, n: (o?.n ?? 0) + 1 }))
            setDirty(false)
            setSwitchTo(null)
          }
        }}
      />
    </div>
  )
}

type Confirm = { expected: number; changed: boolean; at: Date }

function Composer({ initial, targets, dayCodes, onDirty }: { initial: Announcement | null; targets: HostTarget[]; dayCodes: DayCode[]; onDirty: (dirty: boolean) => void }) {
  const { t, i18n } = useTranslation()
  const defaultLabel = t('announcementGuest.label')
  const actions = useAnnouncementActions()
  const [saved, setSaved] = useState<Announcement | null>(initial)
  const [form, setForm] = useState(() => formOf(initial, defaultLabel))
  const [problem, setProblem] = useState<Problem | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [deleting, setDeleting] = useState(false)
  // A second press of «Отправить» before the first answer would send twice; the ref closes it at once.
  const sending = useRef(false)

  const body = toBody(form)
  const dirty = saved ? !sameBody(body, toBody(formOf(saved, defaultLabel))) : normaliseText(form.text) !== ''
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  const hasPhoto = Boolean(saved?.photo_url)
  const length = countedLength(form.text)
  const limit = limitFor(hasPhoto)
  const over = overBy(form.text, hasPhoto)
  const nf = new Intl.NumberFormat(i18n.language === 'en' ? 'en-US' : 'ru-RU')
  const tested = Boolean(saved?.tested_at) && !dirty
  const audience = saved?.audience ?? null

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))

  /** One step that may fail: the buttons wait, the failure is told in a sentence. */
  async function step(work: () => Promise<void>) {
    setBusy(true)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setBusy(false)
    }
  }

  const persist = async () => {
    const next = await actions.save.mutateAsync({ id: saved?.id ?? null, body })
    setSaved(next)
    return next
  }
  // What a test, a photo or a send needs: a draft on the server that says what the form says.
  const draftNow = async () => (saved && !dirty ? saved : persist())

  function reset() {
    setSaved(null)
    setForm(formOf(null, defaultLabel))
    setProblem(null)
  }

  const onSave = () =>
    step(async () => {
      await persist()
      showToast('success', t(`${BASE}.saved`))
    })

  const onTest = () =>
    step(async () => {
      const d = await draftNow()
      setSaved(await actions.test.mutateAsync(d.id))
    })

  const onPhoto = (file: File | undefined) => {
    if (!file) return
    // The server would refuse it, too, but only after saving the draft.
    if (overBy(form.text, true) > 0) return setProblem({ code: 'too_long_photo', over: overBy(form.text, true), limit: 1024 })
    return step(async () => {
      const d = await draftNow()
      setSaved(await actions.photo.mutateAsync({ id: d.id, file }))
      showToast('success', t(`${BASE}.photoSaved`))
    })
  }

  const onPhotoRemove = () =>
    step(async () => {
      if (!saved) return
      setSaved(await actions.photo.mutateAsync({ id: saved.id, file: null }))
      showToast('success', t(`${BASE}.photoRemoved`))
    })

  async function onDelete() {
    if (!saved) return
    try {
      await actions.remove.mutateAsync(saved.id)
      setDeleting(false)
      reset()
      showToast('success', t(`${BASE}.removed`))
    } catch (error) {
      setDeleting(false)
      setProblem(problemOf(error))
    }
  }

  async function onSend() {
    if (sending.current || !confirm || !saved) return
    sending.current = true
    try {
      await actions.send.mutateAsync({ id: saved.id, expected: confirm.expected })
      setConfirm(null)
      reset()
      showToast('success', t(`${BASE}.sendStarted`))
    } catch (error) {
      const failure = problemOf(error)
      if (failure.code === 'audience_changed' && failure.audience) {
        // The press never repeats by itself: the number is shown and the staff member presses again.
        setSaved({ ...saved, audience: failure.audience })
        setConfirm({ expected: failure.audience, changed: true, at: new Date() })
      } else {
        setConfirm(null)
        setProblem(failure.code === 'audience_changed' ? { code: 'no_audience' } : failure)
        if (failure.audience === 0) setSaved({ ...saved, audience: 0 })
      }
    } finally {
      sending.current = false
    }
  }

  // Why «Отправить всем» is closed; null when it can open.
  const why = !normaliseText(form.text)
    ? 'whyNoText'
    : over > 0
      ? 'whyOver'
      : saved?.tested_at && dirty
        ? 'whyEdited'
        : !tested
          ? 'whyTest'
          : audience === 0
            ? 'audienceNone'
            : null

  // A saved code that is not in the list any more (switched off since): kept in the form, so the server's refusal is told.
  const goneCode = form.kind === 'catalog' && form.promo !== '' && !dayCodes.some((c) => c.id === form.promo)
  const host = targets.find((h) => h.company_id === form.host)
  const kinds: [ButtonKind, string][] = [
    ['catalog', 'kindCatalog'],
    ['host', 'kindHost'],
    ['none', 'kindNone'],
  ]

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-8">
      <form
        className="space-y-5 rounded-2xl border border-line bg-surface-card p-4 sm:p-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !over) onSave()
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-ink">{t(`${BASE}.${saved ? 'formTitleDraft' : 'formTitle'}`)}</h2>
          {saved && (
            <button type="button" onClick={() => setDeleting(true)} disabled={busy} className="min-h-11 rounded-lg px-2 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50">
              {t(`${BASE}.remove`)}
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="ann-text" className={LABEL}>{t(`${BASE}.text`)}</label>
          <textarea
            id="ann-text"
            value={form.text}
            onChange={(e) => set({ text: e.target.value })}
            rows={7}
            placeholder={t(`${BASE}.textPlaceholder`)}
            aria-describedby="ann-text-hint"
            className={`${FIELD} resize-y py-2.5 leading-relaxed ${over > 0 ? 'border-danger' : ''}`}
          />
          <div className="flex items-start justify-between gap-4">
            <p id="ann-text-hint" className={HINT}>{t(`${BASE}.textHint`)}</p>
            <p className={`shrink-0 text-right text-xs tabular-nums ${over > 0 ? 'font-semibold text-danger' : 'text-ink-muted'}`}>
              <span>{t(`${BASE}.counter`, { length: nf.format(length), limit: nf.format(limit) })}</span>
              {over > 0 && <span className="block">{t(`${BASE}.over`, { count: over })}</span>}
            </p>
          </div>
          {over > 0 && hasPhoto && <p className="text-xs text-danger">{t(`${BASE}.photoLimit`, { count: over })}</p>}
        </div>

        <div className="space-y-1.5">
          <span className={LABEL}>{t(`${BASE}.photo`)}</span>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-line-field p-3">
            {saved?.photo_url ? (
              <img src={saved.photo_url} alt="" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
            ) : (
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-surface-page text-ink-muted/60">
                <Camera className="h-5 w-5" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-[9rem] flex-1">
              <p className="text-sm font-semibold text-ink">{t(`${BASE}.${hasPhoto ? 'photoSaved' : 'photoNone'}`)}</p>
              <p className={HINT}>{t(`${BASE}.photoHint`)}</p>
            </div>
            <label className={`${SECONDARY} cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`}>
              {t(`${BASE}.${hasPhoto ? 'photoChange' : 'photoAdd'}`)}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  onPhoto(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </label>
            {hasPhoto && (
              <button type="button" onClick={onPhotoRemove} disabled={busy} className={SECONDARY}>
                {t(`${BASE}.photoRemove`)}
              </button>
            )}
          </div>
        </div>

        <fieldset className="space-y-1.5">
          <legend className={LABEL}>{t(`${BASE}.kind`)}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {kinds.map(([kind, key]) => (
              <label
                key={kind}
                className="flex min-h-[72px] cursor-pointer flex-col justify-center rounded-xl border border-line bg-surface-card px-3.5 py-2.5 has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
              >
                <input
                  type="radio"
                  name="ann-kind"
                  value={kind}
                  checked={form.kind === kind}
                  onChange={() => setForm((f) => withKind(f, kind))}
                  className="sr-only"
                />
                <span className="text-sm font-bold text-ink">{t(`${BASE}.${key}`)}</span>
                <span className={HINT}>{t(`${BASE}.${key}Hint`)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {form.kind === 'host' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="ann-host" className={LABEL}>{t(`${BASE}.host`)}</label>
              <Select value={form.host} onValueChange={(host) => set({ host, promo: '' })}>
                <SelectTrigger id="ann-host">
                  <SelectValue placeholder={t(`${BASE}.hostPick`)} />
                </SelectTrigger>
                <SelectContent>
                  {targets.map((h) => (
                    <SelectItem key={h.company_id} value={h.company_id}>{h.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {targets.length === 0 && <p className={HINT}>{t(`${BASE}.noHosts`)}</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ann-promo" className={LABEL}>{t(`${BASE}.promo`)}</label>
              <Select value={form.promo || NO_PROMO} onValueChange={(promo) => set({ promo: promo === NO_PROMO ? '' : promo })} disabled={!host}>
                <SelectTrigger id="ann-promo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PROMO}>{t(`${BASE}.promoNone`)}</SelectItem>
                  {host?.promo_codes.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{`${p.code} · ${discount(p, nf)}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        {form.kind === 'catalog' && (dayCodes.length > 0 || goneCode) && (
          <div className="space-y-1.5">
            <label htmlFor="ann-day-promo" className={LABEL}>{t(`${BASE}.dayPromo`)}</label>
            <Select value={form.promo || NO_PROMO} onValueChange={(promo) => set({ promo: promo === NO_PROMO ? '' : promo })}>
              <SelectTrigger id="ann-day-promo" aria-describedby="ann-day-promo-hint">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PROMO}>{t(`${BASE}.promoNone`)}</SelectItem>
                {goneCode && <SelectItem value={form.promo}>{t(`${BASE}.dayPromoGone`)}</SelectItem>}
                {dayCodes.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{`${c.code} · ${discount(c, nf)}`}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p id="ann-day-promo-hint" className={HINT}>{t(`${BASE}.dayPromoHint`)}</p>
          </div>
        )}
        {form.kind === 'catalog' && dayCodes.length === 0 && !goneCode && <p className={HINT}>{t(`${BASE}.noDayCodes`)}</p>}

        {form.kind !== 'none' && (
          <div className="space-y-1.5">
            <label htmlFor="ann-label" className={LABEL}>{t(`${BASE}.buttonLabel`)}</label>
            <input
              id="ann-label"
              value={form.label}
              onChange={(e) => set({ label: e.target.value })}
              maxLength={40}
              aria-describedby={form.kind === 'host' ? 'ann-label-hint' : undefined}
              className={`${FIELD} h-11`}
            />
            {form.kind === 'host' && <p id="ann-label-hint" className={HINT}>{t(`${BASE}.hostHint`)}</p>}
          </div>
        )}

        {tested && (
          <p role="status" className="flex items-start gap-2 rounded-xl bg-success-soft px-4 py-3 text-sm text-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t(`${BASE}.testDone`)}
          </p>
        )}
        {problem && <AnnouncementProblem problem={problem} />}

        <div className="space-y-3 border-t border-line pt-4">
          <p className={HINT} data-testid="audience">
            {audience === null
              ? t(`${BASE}.audienceUnknown`)
              : audience === 0
                ? t(`${BASE}.audienceNone`)
                : `${t(`${BASE}.audience`, { count: audience })} ${t(`${BASE}.audienceWho`)}`}
          </p>
          {why && why !== 'audienceNone' && (
            <p id="ann-why" className="text-xs font-semibold text-ink">{t(`${BASE}.${why}`)}</p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <button type="submit" disabled={busy || over > 0 || !normaliseText(form.text)} className={SECONDARY}>
              {t(`${BASE}.save`)}
            </button>
            <span className="hidden flex-1 sm:block" />
            <button type="button" onClick={onTest} disabled={busy || over > 0 || !normaliseText(form.text)} className={SECONDARY}>
              {t(`${BASE}.test`)}
            </button>
            <button
              type="button"
              onClick={() => saved && setConfirm({ expected: audience ?? 0, changed: false, at: new Date() })}
              disabled={busy || why !== null}
              aria-describedby={why ? 'ann-why' : undefined}
              className={`${STAFF_PRIMARY} whitespace-nowrap`}
            >
              {t(`${BASE}.sendAll`)}
            </button>
          </div>
        </div>
      </form>

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-ink">{t(`${BASE}.previewTitle`)}</h2>
        <AnnouncementPreview text={form.text} photoUrl={saved?.photo_url ?? null} kind={form.kind} label={form.label.trim() || defaultLabel} />
        <p className={HINT}>{t(`${BASE}.previewHint`)}</p>
      </div>

      <ConfirmDialog
        open={deleting}
        title={t(`${BASE}.removeTitle`)}
        message={t(`${BASE}.removeText`)}
        confirmLabel={t(`${BASE}.remove`)}
        variant="danger"
        loading={actions.remove.isPending}
        onConfirm={onDelete}
        onCancel={() => setDeleting(false)}
      />

      <ConfirmDialog
        open={confirm !== null}
        title={t(`${BASE}.confirmTitle`, { count: confirm?.expected ?? 0 })}
        message={t(`${BASE}.confirmText`, { title: firstLine(saved?.text ?? '') })}
        confirmLabel={t(`${BASE}.confirmButton`, { count: confirm?.expected ?? 0 })}
        loading={actions.send.isPending}
        onConfirm={onSend}
        onCancel={() => setConfirm(null)}
      >
        {confirm && (
          <div className="mb-4 space-y-2">
            {confirm.changed && (
              <p role="status" className="rounded-xl bg-accent-soft px-3.5 py-2.5 text-sm font-semibold text-accent-ink">
                {t(`${BASE}.confirmChanged`, { n: confirm.expected })}
              </p>
            )}
            {isNight(confirm.at) && (
              <p className="flex items-start gap-2 rounded-xl bg-warning-soft px-3.5 py-2.5 text-sm text-warning">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {t(`${BASE}.night`, { time: almatyClock(confirm.at).label })}
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}

function discount(p: DayCode, nf: Intl.NumberFormat) {
  if (p.discount_percent) return `${nf.format(Number(p.discount_percent))}\u00a0%`
  if (p.discount_fixed) return `${nf.format(Number(p.discount_fixed))}\u00a0₸`
  return ''
}
