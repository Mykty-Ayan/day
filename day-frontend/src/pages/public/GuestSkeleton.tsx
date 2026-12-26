import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** A guest page's shape while it loads, instead of a line of words on an empty screen: the page then
 *  fills in where the guest already looks. The words stay for a screen reader. The blocks are as tall
 *  as what comes in their place, so nothing jumps. */
function Loading({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="guest-skeleton">
      <span className="sr-only">{t('guest.loading')}</span>
      <div aria-hidden>{children}</div>
    </div>
  )
}

const bone = (size: string) => <span className={`guest-bone block rounded-full ${size}`} />

const tile = (n: number) => (
  <div key={n} className="mx-2 my-4 rounded-[28px] bg-white p-2 pb-4 @2xl/guest:my-2">
    <span className="guest-bone block h-[300px] rounded-[20px]" />
    <div className="flex flex-col gap-3 px-3 pt-4">
      {bone('h-4 w-3/4')}
      {bone('h-6 w-2/5')}
    </div>
  </div>
)

const tiles = <div className="@2xl/guest:grid @2xl/guest:grid-cols-2 @4xl/guest:grid-cols-3">{[1, 2, 3].map(tile)}</div>

/** Flats in a list: the catalogue, a company's site after a search. */
export function TilesLoading() {
  return <Loading>{tiles}</Loading>
}

/** A company's site: its name, the photo with the headline, the flats. */
export function CompanyLoading() {
  return (
    <Loading>
      <div className="flex h-20 items-center gap-3 px-4">
        <span className="guest-bone h-11 w-11 rounded-full" />
        {bone('h-4 w-36')}
      </div>
      <div className="px-2 pb-6">
        <span className="guest-bone block h-[300px] rounded-[28px] @2xl/guest:h-[380px] @4xl/guest:h-[440px]" />
      </div>
      {tiles}
    </Loading>
  )
}

/** A guest's own booking: the hello, the photo with the time left, the stages, the way in and the address. */
export function PanelLoading() {
  return (
    <Loading>
      <div className="mx-auto max-w-[480px] @2xl/guest:max-w-[720px] @4xl/guest:max-w-none">
        <div className="flex h-[72px] items-center gap-3 px-4">
          <span className="guest-bone h-11 w-11 rounded-full" />
          {bone('h-4 w-40')}
        </div>
        <span className="guest-bone m-2 block h-[236px] rounded-[28px] @2xl/guest:h-[320px]" />
        <span className="guest-bone mx-2 my-4 block h-12 rounded-[20px] @4xl/guest:max-w-[560px]" />
        {[1, 2].map((n) => (
          <div key={n} className="mx-2 my-4 flex h-44 flex-col gap-4 rounded-[28px] bg-white p-4">
            {bone('h-6 w-2/5')}
            {bone('h-4 w-3/4')}
          </div>
        ))}
      </div>
    </Loading>
  )
}

/** A flat's page: the photo, the price, three facts, and the dates beside them on a laptop. */
export function StayLoading() {
  return (
    <Loading>
      <div className="mx-auto max-w-[480px] @2xl/guest:max-w-[720px] @4xl/guest:max-w-none">
        <span className="guest-bone m-2 block h-[480px] rounded-[28px] @4xl/guest:h-[520px]" />
        <div className="@4xl/guest:grid @4xl/guest:grid-cols-[minmax(0,1fr)_440px] @4xl/guest:items-start">
          <div className="m-2 flex flex-col gap-3 rounded-[28px] bg-white p-4 @2xl/guest:p-6 @4xl/guest:order-2 @4xl/guest:h-[420px]">
            {bone('h-8 w-40')}
            {bone('h-4 w-3/4')}
          </div>
          <div className="m-2 grid grid-cols-3 gap-2">
            {[1, 2, 3].map((n) => (
              <div key={n} className="flex h-[126px] flex-col justify-between rounded-[28px] bg-white px-4 py-4">
                <span className="guest-bone h-10 w-10 rounded-full" />
                {bone('h-5 w-3/4')}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Loading>
  )
}

/** An article: its heading, the lead, the first parts. */
export function ArticleLoading() {
  return (
    <Loading>
      <div className="mx-auto max-w-[760px]">
        <div className="flex flex-col gap-3 px-6 pb-4 pt-2">
          {bone('h-8 w-5/6')}
          {bone('h-8 w-3/5')}
          {bone('h-4 w-full')}
          {bone('h-4 w-4/5')}
        </div>
        {[1, 2].map((n) => (
          <div key={n} className="mx-2 my-4 flex flex-col gap-3 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
            {bone('h-6 w-2/3')}
            {bone('h-4 w-full')}
            {bone('h-4 w-full')}
            {bone('h-4 w-3/4')}
          </div>
        ))}
      </div>
    </Loading>
  )
}

/** Two cards of words: the friends' code and how it goes. */
export function CardsLoading() {
  return (
    <Loading>
      {[1, 2].map((n) => (
        <div key={n} className="mx-2 my-4 flex flex-col gap-3 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
          {bone('h-4 w-1/3')}
          {bone('h-8 w-1/2')}
          {bone('h-12 w-full')}
        </div>
      ))}
    </Loading>
  )
}
