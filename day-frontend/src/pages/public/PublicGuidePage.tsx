import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { getPublicGuide, pageLanguage } from '../../api/public'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { DAY_PALETTE, retryNetwork } from '../../lib/public-stay'
import { GuestFrame, LoadFailed } from './GuestFrame'
import { GuestLink } from './GuestLink'
import { GuideLinks } from './GuideLinks'
import { ArticleLoading } from './GuestSkeleton'

/** An article of Day's for guests (/guide/<slug>), in the guest's language or in English. A search reads the
 *  same text (link_preview.py, guide_preview). */
export default function PublicGuidePage({ slug }: { slug: string }) {
  return <GuestFrame overlay="page" wide>{(locale) => <Guide slug={slug} locale={locale} />}</GuestFrame>
}

function Guide({ slug, locale }: { slug: string; locale: string }) {
  const { t } = useTranslation()
  const lang = pageLanguage(locale)
  const guide = useQuery({
    queryKey: ['public-guide', slug, lang],
    queryFn: () => getPublicGuide(slug, lang),
    retry: retryNetwork,
    placeholderData: keepPreviousData,
  })
  const page = guide.data
  useDocumentTitle(page?.title)
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' })
  return (
    <main style={DAY_PALETTE} className="min-h-screen pb-12 text-[#111114]">
      <div className="flex h-20 items-center px-4 pe-24">
        <GuestLink href="/" aria-label={t('guestCatalog.title')} className="flex items-center gap-3">
          <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#111114] text-lg font-bold text-white">D</span>
          <span className="text-base font-bold">Day</span>
        </GuestLink>
      </div>
      {guide.isError && !page && <LoadFailed error={guide.error} onRetry={() => void guide.refetch()} gone={{ 404: t('guestCatalog.guideNotFound') }} />}
      {guide.isPending && <ArticleLoading />}
      {page && (
        // The text is English for a guest whose language Day does not write in: it keeps its own direction.
        <article lang={lang} dir="ltr" className="mx-auto max-w-[760px]">
          <header className="px-6 pb-4 pt-2 @4xl/guest:pt-12">
            <h1 className="font-guest-display text-[32px] font-bold leading-[1.08] tracking-[-0.03em] [overflow-wrap:anywhere] @2xl/guest:text-[48px]">{page.title}</h1>
            <p className="mt-3 text-base leading-relaxed text-[#6B6B74] @4xl/guest:text-lg">{page.lead}</p>
          </header>
          {page.sections.map((section) => (
            <section key={section.heading} className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
              <h2 className="font-guest-display text-2xl font-bold leading-[1.15] tracking-[-0.025em]">{section.heading}</h2>
              {section.text.map((text) => <p key={text} className="mt-3 text-base leading-relaxed">{text}</p>)}
              {section.points.length > 0 && (
                <ul className="mt-3 flex list-disc flex-col gap-2 ps-4 text-base leading-relaxed marker:text-[#6B6B74]">
                  {section.points.map((point) => <li key={point}>{point}</li>)}
                </ul>
              )}
            </section>
          ))}
          <p className="px-6 pt-3 text-sm text-[#6B6B74]">
            {t('guestCatalog.guidePublished', { date: date.format(new Date(`${page.published}T00:00:00`)) })}
            {page.source && (
              <>
                {' · '}
                {t('guestCatalog.guideSource')}{' '}
                <a href={page.source.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{page.source.name}</a>
              </>
            )}
          </p>
        </article>
      )}
      {page && (
        <div className="mx-auto max-w-[760px]">
          <GuestLink href="/" className="m-2 mt-4 flex h-12 items-center justify-center rounded-full bg-[var(--accent)] text-base font-semibold text-[var(--on-accent)]">
            {t('guestCatalog.findFlat')}
          </GuestLink>
          <GuideLinks locale={locale} but={slug} />
        </div>
      )}
    </main>
  )
}
