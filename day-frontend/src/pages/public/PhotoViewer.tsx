import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, LoaderCircle, X } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { useSwipeDownToClose } from '../../hooks/useSwipeDownToClose'
import { letGo, photoAt, turnPhoto } from './photo-strip'
import { useBackCloses } from './window-back'

// Round glass buttons over a photo.
export const GLASS = 'flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-black/40 text-white backdrop-blur-md'
// Arrows over the photos only where there is a mouse: a phone turns them by a swipe.
const ARROW = `${GLASS} absolute top-1/2 z-10 hidden -translate-y-1/2 [@media(hover:hover)]:flex`

/** The previous and the next photo of a strip, over its middle; none past the ends. */
export function PhotoArrows({ at, total, onTurn, prev, next }: { at: number; total: number; onTurn: (by: 1 | -1) => void; prev: string; next: string }) {
  return (
    <>
      {at > 0 && (
        <button type="button" onClick={() => onTurn(-1)} aria-label={prev} className={`${ARROW} start-3`}>
          <ChevronLeft className="h-5 w-5 rtl:rotate-180" aria-hidden />
        </button>
      )}
      {at < total - 1 && (
        <button type="button" onClick={() => onTurn(1)} aria-label={next} className={`${ARROW} end-3`}>
          <ChevronRight className="h-5 w-5 rtl:rotate-180" aria-hidden />
        </button>
      )}
    </>
  )
}

/** Photos on the whole screen: a strip to swipe sideways, a swipe down or the button closes it.
 *  `at` is the photo on the screen, `onAt` hears the guest turn it; a photo's caption goes under it.
 *  A video plays in its place in the strip; `onRefresh` gets new links when one no longer opens. */
export function PhotoViewer({
  photos,
  at,
  onAt,
  onClose,
  onRefresh,
}: {
  photos: { url: string; caption?: string | null; kind?: 'photo' | 'video' }[]
  at: number
  onAt: (n: number) => void
  onClose: () => void
  onRefresh?: () => Promise<unknown>
}) {
  const { t } = useTranslation()
  const strip = useRef<HTMLDivElement | null>(null)
  const { dialog: swipeDialog, body: swipeBody, touchAction } = useSwipeDownToClose(onClose)
  useBackCloses(onClose)
  const caption = photos[at]?.caption
  return (
    <Modal
      label={t(photos.some((p) => p.kind === 'video') ? 'guestPanel.media' : 'guest.photos')}
      onClose={onClose}
      onKeyDown={(e) => {
        // On a computer the arrow keys turn the photos, in the reading direction; on a video they wind it.
        if (e.target instanceof HTMLVideoElement) return
        const rtl = document.documentElement.dir === 'rtl'
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          const forward = (e.key === 'ArrowRight') !== rtl
          if (forward ? at < photos.length - 1 : at > 0) turnPhoto(strip.current, forward ? 1 : -1)
        }
      }}
      {...swipeDialog}
      // pan-x pinch-zoom: the strip keeps its sideways scroll and the pinch, a drag down is ours (swipe-down closes).
      style={{ touchAction }}
      className="fixed inset-0 z-overlay bg-black [overscroll-behavior:contain]"
    >
      <div ref={swipeBody} className="flex h-full flex-col">
        <div className="flex items-center justify-between p-3 text-white">
          <span dir="ltr" className="text-sm">{at + 1} / {photos.length}</span>
          <button type="button" autoFocus onClick={onClose} aria-label={t('guest.close')} className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="relative flex min-h-0 flex-1">
          <div
            // Opened on the photo tapped, once: later scrolling is the guest's.
            ref={(el) => {
              strip.current = el
              if (el && !el.dataset.opened) {
                el.dataset.opened = '1'
                el.scrollTo({ left: at * el.clientWidth * (document.documentElement.dir === 'rtl' ? -1 : 1) })
              }
            }}
            onScroll={(e) => onAt(photoAt(e.currentTarget))}
            {...letGo}
            className="flex flex-1 snap-x snap-mandatory overflow-x-auto"
            style={{ touchAction }}
          >
            {photos.map((photo, n) => {
              const label = photo.caption ?? t('guest.photoOf', { n: n + 1, total: photos.length })
              // By its place: a new link to the same file must not start the video from an empty screen.
              return photo.kind === 'video' ? (
                <VideoSlide key={n} src={photo.url} label={label} active={n === at} near={Math.abs(n - at) === 1} onRefresh={onRefresh} />
              ) : (
                <img key={n} src={photo.url} data-photo alt={label} className="h-full w-full flex-none snap-center object-contain [scroll-snap-stop:always]" />
              )
            })}
          </div>
          <PhotoArrows at={at} total={photos.length} onTurn={(by) => turnPhoto(strip.current, by)} prev={t('guest.photoPrev')} next={t('guest.photoNext')} />
        </div>
        {caption && <p dir="auto" data-testid="photo-caption" className="max-h-[30%] overflow-y-auto whitespace-pre-line px-6 pb-6 pt-3 text-center text-base leading-snug text-white">{caption}</p>}
      </div>
    </Modal>
  )
}

/** A video in the strip: it plays at once when it comes onto the screen and stops when it leaves.
 *  Its own controls come with the first frame, so the wait shows one sign, not the browser's as well. */
function VideoSlide({ src, label, active, near, onRefresh }: { src: string; label: string; active: boolean; near: boolean; onRefresh?: () => Promise<unknown> }) {
  const { t } = useTranslation()
  const video = useRef<HTMLVideoElement | null>(null)
  const [state, setState] = useState<'wait' | 'ready' | 'failed'>('wait')
  // The links live an hour: one that does not open is asked for anew once, before the guest is told.
  const renewed = useRef(false)

  useEffect(() => {
    const el = video.current
    if (!el) return
    if (!active) {
      el.pause()
      return
    }
    // With its sound if the browser lets it, silent if not: the guest turns it on in the controls.
    void el.play().catch((error: unknown) => {
      if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') return
      el.muted = true
      void el.play().catch(() => setState('ready'))
    })
  }, [active, src])

  async function again() {
    setState('wait')
    await onRefresh?.()
    // A new link has loaded by itself; the same one, after the network failed, has to be told.
    video.current?.load()
    if (active) void video.current?.play().catch(() => undefined)
  }

  return (
    <div data-photo className="relative h-full w-full flex-none snap-center [scroll-snap-stop:always]">
      <video
        ref={video}
        src={src}
        aria-label={label}
        controls={state === 'ready'}
        controlsList="nodownload"
        playsInline
        preload={active ? 'auto' : near ? 'metadata' : 'none'}
        onLoadedData={() => setState('ready')}
        onError={() => {
          if (renewed.current) return setState('failed')
          renewed.current = true
          void again()
        }}
        className="h-full w-full object-contain"
      />
      {state === 'wait' && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-white" aria-hidden>
          <LoaderCircle className="h-9 w-9 motion-safe:animate-spin" />
        </span>
      )}
      {state === 'failed' && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black px-8 text-center text-white">
          <p className="text-base">{t('guestPanel.videoFailed')}</p>
          <button type="button" onClick={() => void again()} className="h-11 rounded-full bg-white px-6 text-sm font-semibold text-[#111114]">
            {t('guest.retry')}
          </button>
        </div>
      )}
    </div>
  )
}
