import { Suspense, lazy } from 'react'
import type { FC } from 'react'
import App from './App.tsx'

// The promo landing page lives at /landing and is code-split so the Studio bundle stays lean.
const LandingPage = lazy(() => import('./components/landing/LandingPage.tsx'))

const isLandingPath = (pathname: string): boolean => pathname.replace(/\/+$/, '') === '/landing'

export const Root: FC = () =>
  isLandingPath(window.location.pathname) ? (
    <Suspense fallback={null}>
      <LandingPage />
    </Suspense>
  ) : (
    <App />
  )
