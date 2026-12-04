import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, preloadMap } from './App.tsx';
import { loadI18n, makeI18n, type Dict, type I18n } from './i18n.ts';
import { preloadBundle } from './lib/data.ts';
import { lightStatusBar } from './lib/device.ts';
import { startPwa } from './lib/pwa.ts';
import { pinnedDataset, startLang } from './state/app.tsx';
import './styles.css';

// Our website only in a window of its own: another site showing it in a frame under its own
// name gets the reader sent to the real one instead (the built site; not while developing).
if (import.meta.env.PROD && window.top !== window.self) {
  try {
    window.top!.location.replace(window.location.href);
  } catch {
    document.documentElement.style.display = 'none';
  }
}

startPwa();
lightStatusBar();

// The map, the timetable and the words of the language the app opens in come together, each
// a file of its own, while the app's own code is taken in.
preloadMap();
preloadBundle(pinnedDataset());
const lang = startLang();
void loadI18n(lang)
  // Its file cannot be had (no connection, nothing kept yet): English, or at worst the keys.
  .catch(() => loadI18n('en'))
  .catch((): I18n => makeI18n('en', {} as Dict))
  .then((i18n) => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App i18n={i18n} />
      </StrictMode>,
    );
  });
