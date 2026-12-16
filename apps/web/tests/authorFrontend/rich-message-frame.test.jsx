// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as libraries from '@eleckoi/dsh-client-html-resources/browser-libraries';
import { RichMessageFrame } from '../../src/modules/authorFrontend/components/RichMessageFrame.jsx';
import { registerOverlayBack } from '../../src/ui/hooks/overlayBack.js';

let root, container, state, listeners, runtime;
beforeEach(() => {
  vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  state = { status: 'ready', error: '', methods: [] }; listeners = new Set();
  runtime = { assetsBaseUrl: '/eleckoi/html/', sdk: libraries, getSnapshot: () => state,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); } };
  window.__ElecKoiHtmlResources = runtime;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount()); container.remove();
  delete window.__ElecKoiHtmlResources; vi.unstubAllGlobals();
});
const props = { message: { id: 'rich-a', conversationId: 'chat-a' }, document: { contentKey: 'content-a', source: '<div>card</div>' } };
const publish = status => act(() => { state = { ...state, status }; listeners.forEach(listener => listener()); });

describe('rich message document lifecycle', () => {
  it('skips duplicate iframe measurements and commits a real resize once', async () => {
    const commits = vi.fn();
    await act(() => root.render(<React.Profiler id="card" onRender={commits}>
      <RichMessageFrame {...props} />
    </React.Profiler>));
    const frame = container.querySelector('iframe');
    const measure = height => act(() => window.dispatchEvent(new MessageEvent('message', {
      source: frame.contentWindow, data: { type: 'eleckoi:rich-height', channel: frame.name, height },
    })));
    await measure(800);
    expect(frame.style.height).toBe('800px');
    commits.mockClear();
    for (let i = 0; i < 10; i++) await measure(800);
    expect(commits).not.toHaveBeenCalled();
    await measure(820);
    expect(commits).toHaveBeenCalledOnce();
    expect(frame.style.height).toBe('820px');
    expect(container.querySelector('iframe')).toBe(frame);
  });

  it('keeps an interactive document after a runtime diagnostic, but reports a fatal mount failure', async () => {
    const onSettled = vi.fn();
    await act(() => root.render(<RichMessageFrame {...props} onSettled={onSettled} />));
    const frame = container.querySelector('iframe');
    const channel = JSON.parse(frame.srcdoc.match(/const channel=("[^"\n]+");/)[1]);
    await act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow,
      data: { type: 'eleckoi:frontend-diagnostic', channel, message: 'Synthetic asynchronous exception' } })));
    expect(container.querySelector('iframe')).toBe(frame);
    expect(container.querySelector('details').textContent).toContain('Synthetic asynchronous exception');
    expect(onSettled).not.toHaveBeenCalled();
    await act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow,
      data: { type: 'eleckoi:frontend-error', channel, message: 'Synthetic mount failure' } })));
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('[role="alert"]').textContent).toContain('Synthetic mount failure');
    expect(onSettled).toHaveBeenCalledWith({ status: 'error', error: 'Synthetic mount failure' });
  });
  it('keeps the measured height through a width change until the document reports its new height', async () => {
    const callbacks = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { callbacks.push(callback); }
      observe() {}
      disconnect() {}
    });
    await act(() => root.render(<RichMessageFrame {...props} />));
    const frame = container.querySelector('iframe');
    const channel = JSON.parse(frame.srcdoc.match(/const channel=("[^"\n]+");/)[1]);
    await act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow,
      data: { type: 'eleckoi:rich-height', channel, height: 80 } })));
    Object.defineProperty(frame, 'clientWidth', { value: 420 });
    await act(() => callbacks.forEach(callback => callback([])));
    expect(frame.style.height).toBe('80px');
    await act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow,
      data: { type: 'eleckoi:rich-height', channel, height: 95 } })));
    expect(frame.style.height).toBe('95px');
  });

  it('keeps an unchanged iframe through streaming and later durable message refreshes', async () => {
    await act(() => root.render(<RichMessageFrame {...props} />));
    const frame = container.querySelector('iframe'), source = frame.srcdoc;
    frame.contentWindow.localCardState = 'retained';
    await act(() => root.render(<RichMessageFrame {...props} message={{ ...props.message, streamingTail: 'synthetic delta' }} />));
    await publish('waiting-for-chat'); await publish('ready');
    await act(() => root.render(<RichMessageFrame {...props} message={{ ...props.message, laterMessageId: 'user-b' }} />));
    expect(container.querySelector('iframe')).toBe(frame); expect(frame.srcdoc).toBe(source);
    expect(frame.contentWindow.localCardState).toBe('retained');
  });
  it('replaces document identity only when authored content changes', async () => {
    await act(() => root.render(<RichMessageFrame {...props} />));
    const first = container.querySelector('iframe').srcdoc;
    await act(() => root.render(<RichMessageFrame {...props} document={{ contentKey: 'content-b', source: '<div>updated card</div>' }} />));
    expect(container.querySelector('iframe').srcdoc).not.toBe(first);
    expect(container.querySelector('iframe').srcdoc).toContain('updated card');
  });
  it('lets the top extension overlay consume Back, then releases its listeners', () => {
    const underlying = vi.fn(), first = vi.fn(() => true), second = vi.fn(() => true);
    window.addEventListener('eleckoi:platform-back', underlying);
    const stopFirst = registerOverlayBack(first), stopSecond = registerOverlayBack(second, window, 200);
    try {
      window.dispatchEvent(new Event('eleckoi:platform-back', { cancelable: true }));
      expect(second).toHaveBeenCalledOnce(); expect(first).not.toHaveBeenCalled(); expect(underlying).not.toHaveBeenCalled();
      stopSecond(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      expect(first).toHaveBeenCalledOnce();
      stopFirst(); window.dispatchEvent(new Event('eleckoi:platform-back'));
      expect(underlying).toHaveBeenCalledOnce();
    } finally { stopFirst(); stopSecond(); window.removeEventListener('eleckoi:platform-back', underlying); }
  });
});
