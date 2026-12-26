import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { SWIPE_CLOSE, ZOOMED_SCALE, swipeAxis, swipeVerdict } from '../lib/swipe-down'

type Drag = { id: number; x: number; y: number; t: number; mode: 'wait' | 'down' | 'other' }

/**
 * A touch drag down on a full-screen viewer moves its content with the finger and fades the black
 * behind it; lifted far enough or flicked, it closes, else it springs back. Touch only: a mouse,
 * the keys and the close button are as they were. A drag to the side is left to the photos' strip
 * (the viewer must set `touch-action: pan-x`, so the browser keeps the sideways scroll and leaves
 * the vertical drag to us). While the page is pinch-zoomed the gesture is off and `touchAction` is
 * `auto`, so the guest moves about the zoomed photo as before; put it on the viewer and its strip. Two fingers do nothing. With reduced motion nothing follows or springs.
 * Put `dialog` on the viewer's root and `body` on the box that moves.
 */
export function useSwipeDownToClose(
  onClose: () => void,
  /** `backdrop: false`: the black behind is not the root's own (a window from the bottom edge), leave the root's colour. */
  { backdrop = true }: { backdrop?: boolean } = {},
): {
  dialog: {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => void
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => void
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => void
  }
  body: (el: HTMLDivElement | null) => void
  touchAction: string
} {
  const box = useRef<HTMLDivElement | null>(null)
  const drag = useRef<Drag | null>(null)
  const touches = useRef(new Set<number>())
  const [zoomed, setZoomed] = useState(false)

  // Without visualViewport the page counts as not zoomed.
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const read = () => setZoomed(view.scale > ZOOMED_SCALE)
    read()
    view.addEventListener('resize', read)
    return () => view.removeEventListener('resize', read)
  }, [])

  const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const show = (root: HTMLElement, dy: number, spring: boolean) => {
    const moving = box.current
    if (moving) {
      moving.style.transition = spring ? 'transform 200ms ease-out' : ''
      moving.style.transform = dy ? `translateY(${dy}px)` : ''
    }
    if (backdrop) root.style.backgroundColor = dy ? `rgba(0, 0, 0, ${Math.max(0, 1 - dy / (SWIPE_CLOSE * 3))})` : ''
  }

  return {
    touchAction: zoomed ? 'auto' : 'pan-x pinch-zoom',
    body: (el) => {
      box.current = el
    },
    dialog: {
      onPointerDown(e) {
        if (e.pointerType !== 'touch' || zoomed) return
        touches.current.add(e.pointerId)
        // A second finger ends the gesture: it is a pinch or a hand on the screen, not a swipe.
        if (touches.current.size > 1) {
          if (drag.current) show(e.currentTarget, 0, false)
          drag.current = null
        } else drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, mode: 'wait' }
      },
      onPointerMove(e) {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        const dx = e.clientX - d.x
        const dy = e.clientY - d.y
        if (d.mode === 'wait') d.mode = swipeAxis(dx, dy, zoomed)
        if (d.mode === 'down' && !still()) show(e.currentTarget, dy, false)
      },
      onPointerUp(e) {
        touches.current.delete(e.pointerId)
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        drag.current = null
        const verdict = swipeVerdict(e.clientX - d.x, e.clientY - d.y, e.timeStamp - d.t, zoomed)
        if (verdict === 'close') onClose()
        else show(e.currentTarget, 0, verdict === 'back' && !still())
      },
      onPointerCancel(e) {
        // The browser took the touch for a sideways scroll: the strip's, not ours.
        touches.current.delete(e.pointerId)
        if (drag.current?.id === e.pointerId) {
          drag.current = null
          show(e.currentTarget, 0, false)
        }
      },
    },
  }
}
