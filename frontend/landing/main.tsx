import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { LandingPage } from '../src/components/landing/LandingPage.tsx'

// Standalone promo build: only the landing page, no Studio/App bundle.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LandingPage />
  </StrictMode>,
)
