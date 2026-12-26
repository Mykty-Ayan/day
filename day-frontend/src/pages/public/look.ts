// The look the guest pages share, as the mockup (28.10): white cards on the grey page.
// One scale for all of them (the owner, 26 Dec 2026, from the layout guides of Apple, Material, Fluent,
// Carbon, Atlassian and Ant), held by tests/unit/guest-scale.spec.ts:
// - space 4, 8, 12, 16, 24, 32, 48: up to 12 inside a thing, 16 between things, more between parts of a page;
// - corners 28 for a card or a window, 20 for what lies in it, 12 for a field or a small picture, round for a button;
// - text 12, 14, 16, 18, 24, 32, 48; what a finger presses is 44 or more.
export const CARD = 'mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6'
export const H2 = 'font-guest-display text-2xl font-bold leading-tight tracking-[-0.025em]'
export const MUTE = 'text-[#6B6B74]'
// A field of the guest pages: grey, no frame until it has the focus.
export const FIELD = 'h-12 rounded-xl border border-transparent bg-[#F3F3F6] px-4 text-base outline-none focus:border-[var(--accent)]'
// A field the guest types in: framed, as the profile's name.
export const INPUT = 'h-12 w-full rounded-xl border-[1.5px] border-[#8F8F9B] bg-white px-4 text-base outline-none focus:border-[var(--accent)]'
