import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useChangeStickerSecret, useStickerSecret } from '../../hooks/useProperties'
import Button from '../ui/Button'
import ConfirmDialog from '../ui/ConfirmDialog'
import { showToast } from '../ui/Toast'
import CopyLink from './CopyLink'

/** The link for the NFC tag or the QR code in the flat: the flat's guest page and the secret
 *  that opens «Вы живёте здесь?» on it. A new secret stops the link written before. */
export default function StickerLinkCard({ propertyId, guestPage }: { propertyId: string; guestPage: string }) {
  const { t } = useTranslation()
  const secret = useStickerSecret(propertyId)
  const change = useChangeStickerSecret(propertyId)
  const [asking, setAsking] = useState(false)

  return (
    <section aria-label={t('properties.sticker.title')} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-card p-5">
      <div className="min-w-0">
        <h2 className="text-sm font-bold text-ink">{t('properties.sticker.title')}</h2>
        <p className="mt-1 text-xs text-ink-muted">{t('properties.sticker.hint')}</p>
      </div>
      {secret.isError ? (
        <p className="text-xs text-danger">{t('properties.calendar.failed')}</p>
      ) : (
        <>
          <CopyLink value={secret.data && `${guestPage}?nfc=${secret.data}`} label={t('properties.sticker.title')} />
          <Button variant="secondary" onClick={() => setAsking(true)} disabled={!secret.data} className="self-start">
            {t('properties.sticker.change')}
          </Button>
        </>
      )}

      <ConfirmDialog
        open={asking}
        title={t('properties.sticker.changeTitle')}
        message={t('properties.sticker.changeMessage')}
        confirmLabel={t('properties.sticker.change')}
        variant="danger"
        loading={change.isPending}
        onConfirm={() =>
          change.mutate(undefined, {
            onSuccess: () => {
              setAsking(false)
              showToast('success', t('properties.sticker.changed'))
            },
            onError: () => showToast('error', t('properties.sticker.changeFailed')),
          })
        }
        onCancel={() => setAsking(false)}
      />
    </section>
  )
}
