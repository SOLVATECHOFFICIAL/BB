import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { GlobalErrorModal } from './components/GlobalErrorModal.tsx';
import { AuthProvider } from './contexts/AuthContext.tsx';
import { SeasonProvider } from './context/SeasonContext.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Non-fatal in sandboxed or restricted environments
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AuthProvider>
      <SeasonProvider>
        <App />
        <GlobalErrorModal />
      </SeasonProvider>
    </AuthProvider>
  </ErrorBoundary>
);
