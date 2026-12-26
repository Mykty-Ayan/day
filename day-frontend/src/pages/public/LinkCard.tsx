import { ChevronRight } from 'lucide-react'
import { GuestLink } from './GuestLink'

/** A white card of links to other pages of Day's own for guests: the complexes, the articles. */
export function LinkCard({ id, title, links }: { id: string; title: string; links: { href: string; label: string; count?: number }[] }) {
  return (
    <section aria-labelledby={id} className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
      <h2 id={id} className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{title}</h2>
      <ul className="mt-2">
        {links.map(({ href, label, count }) => (
          <li key={href}>
            <GuestLink href={href} className="flex min-h-11 items-center justify-between gap-3 py-2 text-base font-semibold leading-snug">
              <span dir="auto">{label}</span>
              <span className="flex shrink-0 items-center gap-1 text-sm font-normal text-[#6B6B74]">
                {count}
                <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
              </span>
            </GuestLink>
          </li>
        ))}
      </ul>
    </section>
  )
}
