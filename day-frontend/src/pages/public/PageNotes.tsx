import type { PublicCatalog } from '../../api/public'

/** What Day tells a guest on its first page and on a city's page, beyond the list of flats. A robot reads the
 *  same (link_preview.py, _notes). */
export function PageNotes({ notes }: { notes: PublicCatalog['notes'] }) {
  if (!notes) return null
  return (
    <section aria-labelledby="page-notes" className="m-2 rounded-[28px] bg-white p-5">
      <h2 id="page-notes" dir="auto" className="font-guest-display text-[22px] font-bold leading-tight tracking-[-0.025em]">{notes.title}</h2>
      <div className="mt-3.5 grid gap-x-8 gap-y-4 @2xl/guest:grid-cols-2">
        {notes.items.map((item) => (
          <div key={item.heading} dir="auto">
            <h3 className="text-[15px] font-bold leading-snug">{item.heading}</h3>
            {item.text.map((text) => <p key={text} className="mt-1 text-sm leading-relaxed text-[#6B6B74]">{text}</p>)}
            {item.link && (
              <a href={item.link.url} className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--accent)]">{item.link.name}</a>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
