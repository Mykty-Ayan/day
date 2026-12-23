import { useState, type ImgHTMLAttributes } from 'react'
import { photoSrcSet, sizedPhoto } from '../../lib/photo-sizes'

/**
 * A flat's photo on a guest page, at the size it is shown (src/lib/photo-sizes.ts).
 * A photo stored before copies were made has none until the copy script runs: the copy
 * fails to load once, and the original takes its place.
 * It comes in softly once it is whole, over the grey of its frame (.guest-photo); one the
 * browser already has shows at once.
 */
export function GuestPhoto({ src, sizes, className = '', ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet' | 'onLoad' | 'onError'> & { src: string; sizes: string }) {
  // Kept by address: a new photo in the same place gets its copies tried again.
  const [failed, setFailed] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const srcSet = photoSrcSet(src)
  const copies = srcSet && failed !== src ? { src: sizedPhoto(src, 720), srcSet, sizes } : { src }
  return (
    <img
      {...rest}
      {...copies}
      ref={(el) => {
        if (el?.complete && el.naturalWidth > 0) setShown(true)
      }}
      data-wait={shown ? undefined : ''}
      className={`guest-photo ${className}`}
      onLoad={() => setShown(true)}
      // With no copy left to try, the photo's words take its place.
      onError={() => ('srcSet' in copies ? setFailed(src) : setShown(true))}
    />
  )
}
