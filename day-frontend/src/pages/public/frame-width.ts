import { createContext, useContext } from 'react'

// From this frame width (Tailwind's @4xl, 56rem) a page sets its parts side by side, as on a
// laptop; the frame's own width, not the window's: a page not yet laid out wide stays a column.
export const WIDE_FRAME = 896
export const FrameWide = createContext(false)

/** True while the guest frame is a laptop's width: a page lays its parts out side by side. */
export function useWideFrame(): boolean {
  return useContext(FrameWide)
}
