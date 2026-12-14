import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { APP, RAIZ, redirigirDesdeRaiz } from './lib/apps';
import './styles.css';

if (!APP) redirigirDesdeRaiz();
else {
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
  if (import.meta.env.PROD && 'serviceWorker' in navigator)
    navigator.serviceWorker.register(RAIZ + 'sw.js').catch(() => {
      /* sin service worker el sitio funciona igual */
    });
}
