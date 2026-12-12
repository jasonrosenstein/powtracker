import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { PlanProvider } from './components/Plan.tsx'
import { NATIVE } from './lib/origin.ts'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PlanProvider>
      <App />
    </PlanProvider>
  </StrictMode>,
)

// Native builds already carry their own shell. Registration is optional on the web.
if (import.meta.env.PROD && !NATIVE && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./offline.js').catch(() => {})
}
