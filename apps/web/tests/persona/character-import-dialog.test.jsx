// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CharacterImportDialog } from '../../src/modules/persona/components/CharacterImportDialog.jsx';

let container, root;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const testFile = () => new File(['{}'], 'synthetic-card.json', { type: 'application/json' });

async function pickFiles({ onDiscard = vi.fn(async () => {}), onPrepare, onImported, onClose = vi.fn(), files = [testFile()] }) {
  await act(async () => root.render(<CharacterImportDialog onClose={onClose}
    onImported={onImported} onPrepare={onPrepare} onDiscard={onDiscard} />));
  await act(async () => [...document.querySelectorAll('button')]
    .find(button => button.textContent.includes('酒馆角色卡')).click());
  const input = document.querySelector('input[type=file]');
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
}

async function prepare(importable, files = [testFile()]) {
  const onImported = vi.fn(async () => {});
  const onPrepare = vi.fn(async () => ({ token: 'synthetic-import', items: [{
    id: 'item-1', name: 'Synthetic card', summary: 'Synthetic summary', imageAvailable: false,
    importable, errorMessage: importable ? '' : 'Invalid card structure',
    warnings: importable ? ['Variable rule could not be converted'] : [],
  }] }));
  await pickFiles({ onPrepare, onImported, files });
  expect(onPrepare).toHaveBeenCalledWith('sillytavern', files, expect.any(AbortSignal));
  return { button: document.querySelector('.product-dialog-actions button:last-child'), onImported };
}

describe('character import warnings', () => {
  it('uses only the two cover slices for a large PNG preview and revokes it on close', async () => {
    const file = new File(['headARCHIVEtail'], 'card.png', { type: 'image/png' });
    const slice = vi.spyOn(file, 'slice');
    const create = vi.fn(() => 'blob:cover'), revoke = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    });
    await pickFiles({ files: [file], onPrepare: async () => ({ token: 'preview', items: [{
      id: 'card', imageAvailable: true, imageRanges: [{ start: 0, end: 4 }, { start: 11, end: 15 }],
      name: 'Synthetic', importable: true,
    }] }) });
    expect(slice.mock.calls).toEqual([[0, 4], [11, 15]]);
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ size: 8, type: 'image/png' }));
    expect(document.querySelector('.character-import-preview-image img').src).toBe('blob:cover');
    await act(async () => root.render(null));
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:cover');
  });

  it('aborts reading and discards a preview that arrived after cancellation', async () => {
    const pending = Promise.withResolvers();
    const onPrepare = vi.fn(() => pending.promise), onClose = vi.fn(), onDiscard = vi.fn(async () => {});
    await pickFiles({ onPrepare, onClose, onDiscard });
    await act(async () => document.querySelector('.transfer-waiting-dialog button').click());
    expect(onPrepare.mock.calls[0][2].aborted).toBe(true);
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => pending.resolve({ token: 'late', items: [] }));
    expect(onDiscard).toHaveBeenCalledExactlyOnceWith('late');
  });

  it.each(['cancel', 'unmount'])('releases the preview once on %s', async action => {
    const onDiscard = vi.fn(async () => {});
    await pickFiles({ onDiscard, onPrepare: async () => ({ token: 'preview', items: [] }) });
    if (action === 'cancel') await act(async () => document.querySelector('.product-dialog-actions button').click());
    await act(async () => root.render(null));
    expect(onDiscard).toHaveBeenCalledExactlyOnceWith('preview');
  });

  it('shows both waiting phases and returns to the review with the error when importing fails', async () => {
    const preparing = Promise.withResolvers();
    const importing = Promise.withResolvers();
    const onClose = vi.fn();
    const onPrepare = vi.fn(() => preparing.promise);
    const onImported = vi.fn(() => importing.promise);
    await pickFiles({ onPrepare, onImported, onClose });
    const waiting = () => document.querySelector('.transfer-waiting-dialog');
    expect(waiting().textContent).toContain('正在读取文件');
    expect(waiting().textContent).toContain('synthetic-card.json');
    expect(waiting().querySelector('[role=progressbar]').hasAttribute('aria-valuenow')).toBe(false);
    expect(document.activeElement).toBe(waiting().querySelector('button'));
    expect(onPrepare).toHaveBeenCalledOnce();
    await act(async () => preparing.resolve({ token: 'synthetic-import', items: [{ id: 'card', name: '合成角色', importable: true }] }));
    expect(waiting()).toBeNull();
    await act(async () => document.querySelector('.product-dialog-actions button:last-child').click());
    expect(waiting().textContent).toContain('正在写入角色和素材');
    await act(async () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(onClose).not.toHaveBeenCalled();
    expect(onImported).toHaveBeenCalledExactlyOnceWith('synthetic-import');

    await act(async () => importing.reject(new Error('Synthetic write failure')));
    expect(waiting()).toBeNull();
    expect(document.querySelector('[role=alert]').textContent).toContain('Synthetic write failure');
    expect(document.querySelector('.character-import-preview-item').textContent).toContain('合成角色');
  });

  it('passes every selected file and its reported size beyond the former count and byte ceilings', async () => {
    const files = Array.from({ length: 101 }, (_, index) => {
      const file = new File(['{}'], `synthetic-card-${index}.json`, { type: 'application/json' });
      Object.defineProperty(file, 'size', { value: 64 * 1024 * 1024 + 1 });
      return file;
    });
    const { button } = await prepare(true, files);
    expect(button.disabled).toBe(false);
  });

  it('shows a conversion warning while allowing the valid card to import', async () => {
    const { button, onImported } = await prepare(true);
    expect(document.querySelector('.character-import-warning').textContent)
      .toBe('Variable rule could not be converted');
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(onImported).toHaveBeenCalledExactlyOnceWith('synthetic-import');
  });

  it('still blocks a structurally invalid card', async () => {
    const { button, onImported } = await prepare(false);
    expect(button.disabled).toBe(true);
    expect(document.body.textContent).toContain('Invalid card structure');
    expect(onImported).not.toHaveBeenCalled();
  });
});
