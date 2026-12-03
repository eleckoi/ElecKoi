import { useLayoutEffect } from 'react';

export function StartupReady({ onReady }) {
  useLayoutEffect(() => { onReady?.(); }, [onReady]);
  return null;
}
