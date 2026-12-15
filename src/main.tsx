import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installApiClient } from '@/lib/apiClient';
import '@/lib/tauriApi';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './index.css';
import App from './App.tsx';
import { LanguageProvider } from '@/i18n';

installApiClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </StrictMode>,
);
