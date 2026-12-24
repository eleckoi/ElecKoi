// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useWindowAppearance } from '../../src/app/hooks/useWindowAppearance.js';
import { DisplayPreferencesProvider } from '../../src/ui/state/DisplayPreferencesContext.jsx';

it('updates sidebar artwork without clearing document colors on preference snapshots', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('React', React);
  let snapshot = { ui: { sidebar_character_artwork: 'cover' } };
  const listeners = new Set();
  const model = {
    subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback); },
    getSnapshot: () => snapshot,
  };
  function Artwork() { return useWindowAppearance().sidebarCharacterArtwork; }
  const container = document.createElement('div');
  const root = createRoot(container);
  const remove = vi.spyOn(document.documentElement.style, 'removeProperty');
  try {
    await act(async () => root.render(<DisplayPreferencesProvider model={model}><Artwork /></DisplayPreferencesProvider>));
    expect(container.textContent).toBe('cover');
    remove.mockClear();
    for (const artwork of ['cover', 'cover', 'cover', 'avatar']) {
      snapshot = { ui: { sidebar_character_artwork: artwork } };
      await act(async () => listeners.forEach(listener => listener()));
      expect(container.textContent).toBe(artwork);
    }
    expect(remove).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    remove.mockRestore();
    vi.unstubAllGlobals();
  }
});
