import { CalendarX2, CigaretteOff, Clock, IdCard, Moon, PartyPopper, PawPrint, ScrollText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ruleItems, type RuleKind } from '../../lib/public-stay'

const RULE_ICONS: Record<RuleKind, typeof ScrollText> = { smoke: CigaretteOff, quiet: Moon, pets: PawPrint, party: PartyPopper, id: IdCard, cancel: CalendarX2, time: Clock, other: ScrollText }

/** Short house rules one by one, each with its icon, as the mockup; null for prose, which stays one text. */
export function RuleList({ text }: { text: string }) {
  const { t } = useTranslation()
  const items = ruleItems(text)
  if (!items) return null
  return (
    <ul aria-label={t('guest.rules')} className="grid gap-2 @4xl/guest:grid-cols-2">
      {items.map(({ text: rule, kind }) => {
        const Icon = RULE_ICONS[kind]
        return (
          <li key={rule} dir="auto" className="flex items-center gap-3 text-sm">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"><Icon className="h-5 w-5" aria-hidden /></span>
            {rule}
          </li>
        )
      })}
    </ul>
  )
}

/** The rules in a booking form, a tap away: the same on the flat's page and on a personal link. */
export function RulesDetails({ text }: { text: string }) {
  const { t } = useTranslation()
  return (
    <details className="rounded-[20px] bg-[#F3F3F6] px-4 py-3">
      <summary className="cursor-pointer text-base font-semibold">{t('guest.rules')}</summary>
      <p dir="auto" className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#2A2A30]">{text}</p>
    </details>
  )
}
