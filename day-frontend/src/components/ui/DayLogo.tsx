import { cn } from '../../lib/utils'

/** The «a» of the logo, Day's sign: a ring with one square corner. */
const SIGN = 'M32 0a32 32 0 1 0 0 64h32V32A32 32 0 0 0 32 0Zm0 19.9a12.1 12.1 0 1 1 0 24.2 12.1 12.1 0 0 1 0-24.2Z'
/** The «D» and the «y», traced from the designer's file (Day-logo). */
const LETTERS =
  'M0.2 0L0.1 0.1L0 0.3L0 74.7L0.2 74.8L59.4 74.8L63.9 74.6L67.5 74.2L71.7 73.5L74.5 72.7L77.7 71.6L80.9 70.1L83.3 68.6L86 66.5L88.1 64.4L90.2 61.8L91.9 58.9L93.3 55.7L94.5 52.4L95.4 48.2L96 44.3L96.2 41.8L96.3 39L96.2 33.2L95.8 28.8L95.2 25.1L94.3 21.5L93 17.7L91.7 15.1L89.8 12.1L87.9 9.8L86 8L83.7 6.2L81.3 4.7L79.7 4L77.5 3L75.2 2.2L72.6 1.5L69.8 1L67.3 0.6L63.6 0.2L59.2 0ZM166.5 16.9L166.4 17L166.6 17.6L189.1 74L188.5 75.7L187.6 77.6L186.2 79.8L185.5 80.8L184.5 81.7L183.8 82.3L182.6 83L181.1 83.7L178.9 84L176 84L174.2 83.8L172.1 83.5L171.7 83.5L171.7 83.6L171.7 99L172.1 99.2L176 99.8L180.2 100L183.8 99.8L185.6 99.6L187.5 99.3L189.8 98.7L191.8 97.9L194.5 96.6L196.2 95.5L198.4 93.6L200.2 91.7L201.9 89.4L203.7 86.5L205.1 83.9L205.8 82.4L207.5 78.3L230.3 17L230.2 16.9L230 16.9L210.1 16.9L209.9 17L199.9 50.1L198.9 53.7L198.6 56.3L198.4 56.4L198.2 56.3L198.1 55.2L197.9 53.5L197.4 50.5L187.4 17L187.1 16.9ZM29.7 18.9L47.4 18.9L49.8 19L51.3 19.2L54.2 19.8L56.8 20.7L59.1 22L59.8 22.5L61.1 23.8L62.5 25.5L63.3 26.8L63.8 27.9L64.6 30L65.2 32.6L65.3 34.1L65.5 36.6L65.5 38.2L65.3 40.9L65.1 42.4L64.8 44.1L64.2 46L63.6 47.5L62.9 48.8L61.7 50.4L60.6 51.6L58.9 53L56.4 54.3L54.4 55L51.5 55.6L50 55.8L47 56L29.7 56L29.6 55.9L29.5 55.7L29.5 19.1Z'

/** Day's name as the designer drew it: the letters in the text's colour, the «a» in Day's own. */
export function DayLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 230.3 100" role="img" aria-label="Day" className={cn('w-auto', className)}>
      <path fill="currentColor" fillRule="evenodd" d={LETTERS} />
      <path className="fill-accent" fillRule="evenodd" transform="translate(102.92 14.36) scale(0.9418)" d={SIGN} />
    </svg>
  )
}

/** Day by its sign and name, at the head of its own pages. */
export function DaySign() {
  return (
    <>
      <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-white">
        <svg viewBox="0 0 64 64" className="h-6 w-6">
          <path fill="currentColor" fillRule="evenodd" d={SIGN} />
        </svg>
      </span>
      <span className="text-base font-bold">Day</span>
    </>
  )
}
