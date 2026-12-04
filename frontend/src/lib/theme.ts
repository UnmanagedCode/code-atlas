import { useSyncExternalStore } from 'react';

function subscribe(fn: () => void) {
  const mo = new MutationObserver(fn);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-cc-theme'] });
  return () => mo.disconnect();
}

/** cc's resolved theme as mirrored onto <html> by the bridge (or theme-init.js standalone). */
export function useTheme(): 'light' | 'dark' {
  return useSyncExternalStore(subscribe, () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'));
}
