import { useTranslation } from 'react-i18next'
import { Badge } from '../ui/badge'
import type { DayCodeState as State } from '../../lib/day-promo-codes'

const TONES = { working: 'success', expired: 'warning', usedUp: 'warning', off: 'neutral' } as const

export function DayCodeState({ state }: { state: State }) {
  const { t } = useTranslation()
  return <Badge tone={TONES[state]}>{t(`admin.promo.state.${state}`)}</Badge>
}
