import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const worker = new URL('sw.js', window.location.href);
    void navigator.serviceWorker.register(worker).catch(() => {
      // The site still runs when the browser refuses the offline worker.
    });
  });
}
