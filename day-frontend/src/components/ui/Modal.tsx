import { useState, type ComponentPropsWithoutRef } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'

/**
 * A window over the page, drawn by the caller. Radix keeps the keyboard's focus inside it,
 * hides the page behind from a screen reader, closes it on Escape or a tap outside, and gives
 * the focus back to what opened it. No portal: it stays where it is in the page, with the
 * container queries, the language direction and the theme around it.
 */
export function Modal({
  label,
  onClose,
  children,
  ...content
}: { label: string; onClose: () => void } & Omit<ComponentPropsWithoutRef<typeof DialogPrimitive.Content>, 'title'>) {
  // What had the focus when the window opened: there is no Radix trigger to give it back to.
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Content
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          opener?.focus()
        }}
        {...content}
      >
        <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Root>
  )
}
