import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicStayAnswers } from '../../api/public'
import { cityLabel } from '../../lib/cities'
import { money } from '../../lib/public-stay'

/** What guests ask before booking, answered from the flats on the page: on a company's site and in the
 *  catalogue. A question the flats answer differently is left to each flat's page. A robot reads the same
 *  (link_preview.py, _questions). */
export function GuestQuestions({ answers, locale }: { answers: PublicStayAnswers | null | undefined; locale: string }) {
  const { t } = useTranslation()
  if (!answers) return null
  const a = answers
  // The host's own words stand in their direction inside an Arabic answer (<bdi>).
  const place = `${a.cities.map((city) => cityLabel(city, locale)).join(', ')}${a.complexes.length > 0 ? `: ${a.complexes.join(', ')}` : ''}.`
  const after = a.address_after === 'deposit' ? t('guest.addressAfter') : a.address_after === 'confirm' ? t('guest.addressAfterConfirm') : ''
  const asked: [string, ReactNode][] = []
  if (a.price_from) asked.push([t('guestCompany.faqPrice'), t('guestCompany.faqPriceA', { price: money(a.price_from, locale) })])
  if (a.cities.length > 0) asked.push([t('guestCompany.faqWhere'), <><bdi>{place}</bdi> {after}</>])
  if (a.check_in_hour != null && a.check_out_hour != null) {
    asked.push([t('guestCompany.faqHours'), t('guestCompany.faqHoursA', { from: a.check_in_hour, until: a.check_out_hour })])
  }
  if (a.self_check_in) asked.push([t('guestCompany.faqEntry'), t('guestCompany.faqEntryA')])
  if (a.deposit_from) {
    asked.push([t('guestCompany.faqDeposit'), t(a.deposit_same ? 'guestCompany.faqDepositA' : 'guestCompany.faqDepositFrom', { price: money(a.deposit_from, locale) })])
  }
  if (a.parking) asked.push([t('guestCompany.faqParking'), <bdi>{a.parking[0].toUpperCase() + a.parking.slice(1)}</bdi>])
  if (asked.length === 0) return null
  return (
    <section aria-labelledby="guest-questions" className="guest-rise mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
      <h2 id="guest-questions" className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestCompany.faqTitle')}</h2>
      <dl className="mt-4 grid gap-x-8 gap-y-4 @2xl/guest:grid-cols-2 @4xl/guest:grid-cols-3">
        {asked.map(([question, answer]) => (
          <div key={question}>
            <dt className="text-base font-bold">{question}</dt>
            <dd className="mt-1 text-sm leading-snug text-[#6B6B74]">{answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
