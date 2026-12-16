import { useState, type ImgHTMLAttributes } from 'react'
import { photoSrcSet, sizedPhoto } from '../../lib/photo-sizes'

/**
 * A flat's photo on a guest page, at the size it is shown (src/lib/photo-sizes.ts).
 * A photo stored before copies were made has none until the copy script runs: the copy
 * fails to load once, and the original takes its place.
 */
export function GuestPhoto({ src, sizes, ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> & { src: string; sizes: string }) {
  // Kept by address: a new photo in the same place gets its copies tried again.
  const [failed, setFailed] = useState<string | null>(null)
  const srcSet = photoSrcSet(src)
  if (!srcSet || failed === src) return <img src={src} {...rest} />
  return <img src={sizedPhoto(src, 720)} srcSet={srcSet} sizes={sizes} onError={() => setFailed(src)} {...rest} />
}
