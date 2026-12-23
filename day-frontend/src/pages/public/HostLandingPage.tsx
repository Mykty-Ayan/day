import { useTranslation } from 'react-i18next'
import { Bot, CalendarRange, Globe, Sparkles, Tags, Wallet } from 'lucide-react'
import { GuestFrame } from './GuestFrame'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'

// What Day does for a host, one card each: [icon, title key, text key].
const FEATURES = [
  [CalendarRange, 'board', 'boardText'],
  [Tags, 'prices', 'pricesText'],
  [Sparkles, 'cleaning', 'cleaningText'],
  [Wallet, 'money', 'moneyText'],
  [Globe, 'site', 'siteText'],
  [Bot, 'phone', 'phoneText'],
] as const

/** Day's page for hosts (/host, on the guests' address): what Day does and the way in.
 *  Written for a host, so in the cabinet's languages and its words («объект»). Sign-in and
 *  registration live on the cabinet's address: plain links, which nginx sends there. */
export default function HostLandingPage() {
  return <GuestFrame overlay="page" only={['ru', 'kz', 'en']} wide>{() => <Landing />}</GuestFrame>
}

function Landing() {
  const { t } = useTranslation()
  useDocumentTitle(t('hostLanding.searchTitle'))
  return (
    <main className="min-h-screen pb-10 text-[#111114]">
      <div className="flex h-[76px] items-center gap-2.5 px-4 pe-24">
        <a href="/" aria-label={t('hostLanding.toCatalog')} className="flex items-center gap-2.5">
          <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#111114] text-lg font-bold text-white">D</span>
          <span className="text-base font-bold">Day</span>
        </a>
        <a href="/login" className="ms-auto flex h-11 items-center px-2 text-sm font-semibold">
          {t('guestCatalog.signIn')}
        </a>
      </div>

      <section className="m-2 rounded-[28px] bg-[#111114] p-6 text-white @2xl/guest:p-10 @4xl/guest:p-14">
        <h1 className="font-guest-display text-[32px] font-bold leading-[1.06] tracking-[-0.035em] [overflow-wrap:anywhere] @2xl/guest:text-[44px] @4xl/guest:max-w-[820px] @4xl/guest:text-[64px]">{t('hostLanding.title')}</h1>
        <p className="mb-5 mt-3 text-base leading-relaxed text-white/70 @4xl/guest:mb-8 @4xl/guest:max-w-[620px] @4xl/guest:text-lg">{t('hostLanding.lead')}</p>
        <Join />
      </section>

      <section aria-labelledby="host-features" className="px-2">
        <h2 id="host-features" className="px-3 pb-2 pt-5 font-guest-display text-[22px] font-bold tracking-[-0.025em]">
          {t('hostLanding.featuresTitle')}
        </h2>
        <ul className="flex flex-col gap-2 @2xl/guest:grid @2xl/guest:grid-cols-2 @4xl/guest:grid-cols-3">
          {FEATURES.map(([Icon, title, text]) => (
            <li key={title} className="flex items-start gap-3.5 rounded-[28px] bg-white p-5">
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F1F1F4]">
                <Icon size={20} strokeWidth={1.8} />
              </span>
              <span className="flex flex-col gap-1">
                <b className="text-[16px]">{t(`hostLanding.${title}`)}</b>
                <span className="text-[15px] leading-snug text-[#6B6B74]">{t(`hostLanding.${text}`)}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* A laptop: how to start and the call to join side by side. */}
      <div className="@4xl/guest:grid @4xl/guest:auto-cols-fr @4xl/guest:grid-flow-col">
        <section aria-labelledby="host-start" className="m-2 mt-4 rounded-[28px] bg-white p-5">
          <h2 id="host-start" className="font-guest-display text-[22px] font-bold tracking-[-0.025em]">{t('hostLanding.startTitle')}</h2>
          <ol className="mt-3.5 flex flex-col gap-3.5">
            {(['step1', 'step2', 'step3'] as const).map((step, k) => (
              <li key={step} className="flex items-start gap-3">
                <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[#111114] text-sm font-bold text-white">{k + 1}</span>
                <span className="flex flex-col gap-0.5 pt-0.5">
                  <b className="text-[15px]">{t(`hostLanding.${step}`)}</b>
                  <span className="text-sm leading-snug text-[#6B6B74]">{t(`hostLanding.${step}Hint`)}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="host-join" className="m-2 rounded-[28px] bg-[#111114] p-5 text-white @4xl/guest:mt-4">
          <h2 id="host-join" className="font-guest-display text-[22px] font-bold tracking-[-0.025em]">{t('hostLanding.joinTitle')}</h2>
          <p className="mb-4 mt-2 text-[15px] leading-snug text-white/70">{t('hostLanding.joinText')}</p>
          <Join />
        </section>
      </div>
    </main>
  )
}

function Join() {
  const { t } = useTranslation()
  return (
    <div className="flex gap-2 @2xl/guest:max-w-[420px]">
      <a href="/register" className="flex h-[52px] min-w-0 flex-1 items-center justify-center rounded-full bg-white px-3 text-center text-base font-semibold text-[#111114]">
        {t('hostLanding.join')}
      </a>
      <a href="/login" className="flex h-[52px] shrink-0 items-center justify-center rounded-full border border-white/30 px-5 text-base font-semibold">
        {t('guestCatalog.signIn')}
      </a>
    </div>
  )
}
