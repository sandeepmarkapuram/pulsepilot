import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import './lib/theme';
import App from './App.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { ToastProvider } from './components/Toast.tsx';

// A deploy removes the old hashed chunks, so a tab opened before it can fail to
// import one. Reload once to pick up the new build; the sessionStorage flag (shared
// with the guard in index.html) stops a reload loop.
window.addEventListener('vite:preloadError', (event) => {
  try {
    if (sessionStorage.getItem('pulsepilot-chunk-reload')) return;
    sessionStorage.setItem('pulsepilot-chunk-reload', '1');
  } catch {
    return; // Without storage we can't guard against a loop.
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
