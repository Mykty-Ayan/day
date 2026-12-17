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
