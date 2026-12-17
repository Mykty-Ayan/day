import { ArrowUpRight } from 'lucide-react'
import { format } from 'date-fns'
import { useTranslation } from 'react-i18next'
import type { ButtonKind } from '../../api/announcements'
import { firstLine, restOfText } from '../../lib/announcements'

/** The message as the guest's Telegram draws it. The text is rendered as text: what the staff member
 *  types, tags included, is what they read here, and the server escapes it for the bot the same way. */
export default function AnnouncementPreview({
  text,
  photoUrl,
  kind,
  label,
}: {
  text: string
  photoUrl: string | null
  kind: ButtonKind
  label: string
}) {
  const { t } = useTranslation()
  const title = firstLine(text)
  const rest = restOfText(text)

  return (
    <div data-testid="announcement-preview" className="rounded-2xl bg-[#d9e2ea] p-4">
      <div className="mx-auto max-w-[340px]">
        <div className="overflow-hidden rounded-2xl bg-surface-card text-[#0f1419] shadow-sm">
          {photoUrl && <img src={photoUrl} alt="" className="block aspect-[4/3] w-full object-cover" />}
          <div className="space-y-2 px-3 pb-1.5 pt-2.5 text-[15px] leading-snug">
            {title ? (
              <>
                <p className="break-words font-bold">{title}</p>
                {rest && <p className="whitespace-pre-wrap break-words">{rest}</p>}
              </>
            ) : (
              <p className="text-[#5f6e7b]">{t('admin.announcements.previewEmpty')}</p>
            )}
            <p className="text-[#5f6e7b]">{t('announcementGuest.footer')}</p>
            <p className="text-right text-xs tabular-nums text-[#5f6e7b]">{format(new Date(), 'HH:mm')}</p>
          </div>
        </div>
        {kind !== 'none' && (
          <div className="mt-1 flex items-center justify-center gap-1.5 rounded-xl bg-[#5b7690] px-3 py-2.5 text-[15px] font-medium text-white">
            <span className="min-w-0 break-words text-center">{label}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </div>
        )}
      </div>
    </div>
  )
}
