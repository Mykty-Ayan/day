import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { MotionConfig } from 'framer-motion'
import { inGuestApp } from './lib/guest-app'
import CrashScreen from './components/ui/CrashScreen'
import { routeTree } from './routeTree.gen'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: 1,
    },
  },
})

const router = createRouter({
  routeTree,
  defaultErrorComponent: ({ error }) => <CrashScreen error={error} />,
  // The guests' app only: pages open at the top and Back returns to where the guest was. The router renders its scroll
  // hook only when this option is truthy; the function answers false outside the app, so nothing is restored there.
  scrollRestoration: () => inGuestApp(),
})

// The option turns the router's scroll record on for every page; only the app keeps it (GuestCabinet turns it on
// when the app starts, here it stays on after a reload inside the app).
router.isScrollRestoring = inGuestApp()

// The router writes a scroll down up to 0.1 s late, by then under the page just opened: a guest who scrolled and tapped
// at once got that page at the old place. A page opened by a link starts at the top; Back and Forward keep their place.
let opened = false
router.history.subscribe(({ action }) => {
  // An address put right while the page opens (its marks) is still the same opening.
  if (action.type !== 'REPLACE') opened = action.type === 'PUSH'
})
router.subscribe('onRendered', ({ toLocation }) => {
  if (opened && inGuestApp() && !toLocation.hash) window.scrollTo(0, 0)
  opened = false
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {/* A system asked for less motion gets none: every animation follows it. */}
      <MotionConfig reducedMotion="user">
        <RouterProvider router={router} />
      </MotionConfig>
    </QueryClientProvider>
  )
}
