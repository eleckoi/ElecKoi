// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as libraries from '@eleckoi/dsh-client-html-resources/browser-libraries';
import { MessageBubble } from '../helpers/officialMarkdown.jsx';
import { RichMessageRenderProvider } from '../../src/modules/authorFrontend/hooks/RichMessageRenderContext.jsx';
import { decorateRichDisplayReplacement } from '../../../../packages/shared/src/foundation/richMessage';

let root, container;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const ready = { status: 'ready', error: '' };
  window.__ElecKoiHtmlResources = { assetsBaseUrl: '/eleckoi/html/', sdk: libraries,
    getSnapshot: () => ready, subscribe: () => () => {} };
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount()); container.remove();
  delete window.__ElecKoiHtmlResources; vi.unstubAllGlobals();
});

const message = { id: 'synthetic-reply', conversationId: 'synthetic-chat', role: 'assistant',
  content: '<FINAL>Narrative</FINAL>\n[PANEL-A]\n[PANEL-B]', status: 'complete', pending: false };
const displayContent = 'Narrative\n' + decorateRichDisplayReplacement('<section>First panel</section>')
  + decorateRichDisplayReplacement('<section>Second panel</section>');
const render = value => act(() => root.render(<MessageBubble message={value} />));
async function signal(frame, type, payload = {}) {
  const channel = JSON.parse(frame.srcdoc.match(/const channel=("[^"\n]+");/)[1]);
  await act(() => window.dispatchEvent(new MessageEvent('message', {
    source: frame.contentWindow, data: { type, channel, ...payload },
  })));
}

describe('settled rich message presentation', () => {
  it('keeps each card height across interrupted row reloads and discards edited or deleted cards', async () => {
    const draw = async (visible, content = displayContent, messages = [message]) => {
      await act(() => root.render(<RichMessageRenderProvider messages={messages} enabled={false}>
        {visible && <MessageBubble message={{ ...message, displayContent: content }} />}
      </RichMessageRenderProvider>));
      return [...container.querySelectorAll('iframe')];
    };
    const first = await draw(true);
    for (const [index, frame] of first.entries()) {
      await signal(frame, 'eleckoi:frontend-ready');
      await signal(frame, 'eleckoi:rich-height', { height: (index + 1) * 800 });
    }
    await draw(false);
    expect(first.every(frame => !frame.isConnected)).toBe(true);
    const interrupted = await draw(true);
    expect(interrupted.map(frame => frame.style.height)).toEqual(['800px', '1600px']);
    await signal(interrupted[0], 'eleckoi:rich-height', { height: 1 });
    expect(interrupted[0].style.height).toBe('800px');
    await draw(false);
    const returned = await draw(true);
    expect(returned.map(frame => frame.style.height)).toEqual(['800px', '1600px']);
    await signal(returned[0], 'eleckoi:rich-height', { height: 520 });
    await signal(returned[0], 'eleckoi:frontend-ready');
    expect(returned[0].style.height).toBe('520px');
    await draw(false);
    const edited = await draw(true, displayContent.replace('Second panel', 'Edited panel'));
    expect(edited[0].style.height).toBe('520px');
    expect(edited[1].style.height).not.toBe('1600px');
    await draw(false, displayContent, []);
    expect((await draw(true))[0].style.height).not.toBe('520px');
  });

  it.each(['roleplay', 'agent'])('renders a user display replacement in the %s layout after the sent message is confirmed', async layoutMode => {
    const user = { ...message, id: 'synthetic-user', role: 'user', content: 'I draw my sword. `<FINAL>`\n\n[ACTION]' };
    const projected = 'I draw my sword.\n\n' + decorateRichDisplayReplacement('<section>Player action</section>');
    const draw = value => act(() => root.render(<MessageBubble message={value} layoutMode={layoutMode} />));
    await draw({ ...user, pending: true });
    expect(container.querySelector('iframe')).toBeNull();
    await draw({ ...user, displayContent: projected });
    const frame = container.querySelector('.message.mine iframe');
    expect(frame?.srcdoc).toContain('<section>Player action</section>');
    expect(container.textContent).toContain('I draw my sword.');
    expect(container.textContent).toContain('<FINAL>');
    expect(container.textContent).toContain('[ACTION]');
    await signal(frame, 'eleckoi:frontend-ready');
    await signal(frame, 'eleckoi:rich-height', { height: 80 });
    expect(container.textContent).toContain('I draw my sword.');
    expect(container.textContent).not.toContain('[ACTION]');
    expect(frame.closest('.rich-message-staging').getAttribute('aria-hidden')).toBe('false');
  });

  it('renders an HTML document sent directly by the user and updates it on edit', async () => {
    const user = { ...message, id: 'synthetic-user', role: 'user' };
    const body = label => `\`\`\`html\n<!doctype html><html><body><button>${label}</button></body></html>\n\`\`\``;
    await render({ ...user, content: body('Open') });
    const initial = container.querySelector('iframe');
    expect(initial?.srcdoc).toContain('<button>Open</button>');
    await signal(initial, 'eleckoi:frontend-ready');
    await signal(initial, 'eleckoi:rich-height', { height: 80 });
    await render({ ...user, content: body('Close') });
    const edited = container.querySelector('iframe');
    expect(initial.isConnected).toBe(false);
    expect(edited?.srcdoc).toContain('<button>Close</button>');
    await signal(edited, 'eleckoi:frontend-ready');
    await signal(edited, 'eleckoi:rich-height', { height: 85 });
    expect(edited.closest('.rich-message-staging').getAttribute('aria-hidden')).toBe('false');
  });

  it('retains the committed document during a configuration replacement, then swaps without returning to raw text', async () => {
    await render({ ...message, displayContent });
    const previous = [...container.querySelectorAll('iframe')];
    for (const frame of previous) { await signal(frame, 'eleckoi:frontend-ready'); await signal(frame, 'eleckoi:rich-height', { height: 80 }); }
    const visible = container.querySelector('.rich-message-staging');
    const nextContent = 'Narrative\n' + decorateRichDisplayReplacement('<section>Changed panel</section>');
    await render({ ...message, displayContent: nextContent });
    expect(visible.isConnected).toBe(true);
    expect(visible.style.visibility).not.toBe('hidden');
    expect(previous.every(frame => frame.isConnected)).toBe(true);
    expect(container.textContent).not.toContain('[PANEL-A]');
    const next = [...container.querySelectorAll('iframe')].find(frame => !previous.includes(frame));
    expect(next.closest('.rich-message-staging').style.visibility).toBe('hidden');
    await signal(next, 'eleckoi:frontend-ready');
    expect(visible.isConnected).toBe(true);
    await signal(next, 'eleckoi:rich-height', { height: 120 });
    expect(visible.isConnected).toBe(false);
    expect([...container.querySelectorAll('iframe')]).toEqual([next]);
    expect(next.closest('.rich-message-staging').style.visibility).not.toBe('hidden');
  });
  it('shows a frontend failure instead of waiting forever behind the previous text', async () => {
    await render({ ...message, displayContent });
    const frames = [...container.querySelectorAll('iframe')];
    await signal(frames[0], 'eleckoi:frontend-error', { message: 'Synthetic load failure' });
    await signal(frames[1], 'eleckoi:frontend-ready');
    await signal(frames[1], 'eleckoi:rich-height', { height: 90 });
    expect(container.querySelector('.rich-message-staging').style.visibility).not.toBe('hidden');
    expect(container.querySelector('[role="alert"]').textContent).toContain('Synthetic load failure');
    expect(container.textContent).not.toContain('[PANEL-A]');
  });

  it('keeps the final text visible until every frontend has loaded and measured, then switches once', async () => {
    await render({ ...message, pending: true, status: 'streaming', displayContent: 'Narrative\n[PANEL-A]\n[PANEL-B]' });
    expect(container.querySelector('iframe')).toBeNull();
    await render({ ...message, displayContent });
    expect(container.textContent).toContain('[PANEL-A]');
    const frames = [...container.querySelectorAll('iframe')];
    expect(frames).toHaveLength(2);
    expect(container.querySelector('.rich-message-staging').style.visibility).toBe('hidden');
    await signal(frames[0], 'eleckoi:frontend-ready');
    await signal(frames[0], 'eleckoi:rich-height', { height: 80 });
    expect(container.textContent).toContain('[PANEL-A]');
    await signal(frames[1], 'eleckoi:rich-height', { height: 90 });
    expect(container.textContent).toContain('[PANEL-A]');
    await signal(frames[1], 'eleckoi:frontend-ready');
    expect(container.textContent).not.toContain('[PANEL-A]');
    expect(container.querySelector('.rich-message-staging').style.visibility).not.toBe('hidden');
    await render({ ...message, displayContent, createdAt: '2026-10-10T00:01:00.000Z' });
    expect([...container.querySelectorAll('iframe')]).toEqual(frames);
    expect(frames.map(frame => frame.style.height)).toEqual(['80px', '90px']);
  });

  it.each(['roleplay', 'agent'])('shows a settled speaker’s storyboard image in the %s layout', async layoutMode => {
    const text = '[分镜:开错路]';
    const assetId = '00000000-0000-4000-8000-000000000001';
    const characterId = 'synthetic-character';
    const segment = { id: 'roleplay-tool-call:0', speakerName: '合成发言甲', kind: 'speech', text };
    const result = decorateRichDisplayReplacement(`<figure style="margin:8px 0 10px"><img src="asset://${assetId}" alt="合成分镜"></figure>`);
    const reply = { ...message, characterId, content: '合成发言甲：' + text, roleplayReply: true, roleplayBlocks: [segment] };
    const draw = value => act(() => root.render(<MessageBubble message={value} layoutMode={layoutMode} />));
    await draw({ ...reply, pending: true, status: 'streaming' });
    expect(container.textContent).toContain(text);
    expect(container.querySelector('iframe')).toBeNull();
    await draw({ ...reply, roleplayGroups: [{ id: segment.id, sourceText: text, displayText: result }] });
    const frame = container.querySelector('iframe');
    expect(frame).not.toBeNull();
    const frameDocument = new DOMParser().parseFromString(frame.srcdoc, 'text/html');
    expect(frameDocument.querySelector('figure img')?.getAttribute('src')).toContain(`/eleckoi/character-assets/${characterId}/${assetId}`);
    await signal(frame, 'eleckoi:frontend-ready');
    await signal(frame, 'eleckoi:rich-height', { height: 80 });
    expect(container.textContent).not.toContain(text);
    expect(frame.closest('.rich-message-staging').style.visibility).not.toBe('hidden');
  });
});
