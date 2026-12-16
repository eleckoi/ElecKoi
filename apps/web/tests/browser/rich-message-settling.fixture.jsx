import React from 'react';
import { createRoot } from 'react-dom/client';
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives';
import * as libraries from '@eleckoi/dsh-client-html-resources/browser-libraries';
import { OfficialMarkdownProvider } from '../../src/ui/messages/OfficialMarkdown.jsx';
import { MessageBubble } from '../../src/ui/messages/MessageBubble.jsx';
import { MessageList } from '../../src/modules/chat/components/ChatPanel.jsx';
import { MainPageContext } from '../../src/app/windows/MainPageContext.jsx';
import { RichMessageRenderProvider } from '../../src/modules/authorFrontend/hooks/RichMessageRenderContext.jsx';
import { decorateRichDisplayReplacement } from '../../../../packages/shared/src/foundation/richMessage';
import { installElecKoiAuthorApi } from '@eleckoi/author-sdk/browser';
import '../../src/modules/chat/styles/chat-panel.css';

globalThis.React = React;
const ready = { status: 'ready', error: '' };
window.__ElecKoiHtmlResources = { assetsBaseUrl: new URL('./', document.baseURI).href, sdk: libraries,
  getSnapshot: () => ready, subscribe: () => () => {} };
let nativeVariables = { counter: 7 };
const variableListeners = new Set();
window.updateSyntheticVariables = value => { nativeVariables = structuredClone(value); for (const listener of variableListeners) listener(); };
const runtime = { mountDocument(target, conversationId, messageId) {
  const methods = {
    'context.current': () => ({ surface: 'message-renderer', scope: 'current-character', conversationId, messageId, characterId: 'synthetic-character' }),
    'app.getCapabilities': () => Object.keys(methods).map(method => ({ method })),
    'messages.getPage': () => ({ items: [{ id: messageId, conversationId, role: 'assistant', content: 'Synthetic message', variableState: {} }], hasMore: false }),
    'variables.getState': () => structuredClone(nativeVariables),
    'events.list': () => ({ items: ['messages.changed'] }),
  };
  installElecKoiAuthorApi(target, { request: async (method, params) => methods[method](params), on: (event, listener) => {
    if (event !== 'messages.changed') throw new Error('Synthetic event unavailable');
    const changed = () => listener({ conversationId, reason: 'edited', messageIds: [] });
    variableListeners.add(changed); return () => variableListeners.delete(changed);
  } });
  return () => target.dispatchEvent(new target.Event('pagehide'));
} };
const connection = { getSnapshot: () => runtime, subscribe: () => () => {} };
const view = { characterConfiguration: { scriptRuntimeConnection: connection } };
const root = createRoot(document.querySelector('#root'));
window.probeWindowedCard = async (native, managed) => {
  let Flow, hold = false, held;
  window.cardHeight = 1800;
  window.windowPlugin.factory(() => React).apply({ provide: (_, services) => { Flow = services.Flow; } });
  const message = { id: 'entry-20', conversationId: 'window', role: 'assistant', content: '[CARD]', status: 'complete',
    displayContent: decorateRichDisplayReplacement(`<!doctype html><html><head>
      ${native ? '<meta name="eleckoi-author-api" content="0.1.0">' : ''}
      <style>html,body{margin:0;padding:0}</style></head><body><section>Tall card</section>
      <script>document.querySelector('section').style.height = parent.cardHeight + 'px'</script></body></html>`) };
  const entries = Array.from({ length: 36 }, (_, index) => ({ kind: 'node', key: 'entry-' + index }));
  const nodes = new Map(entries.map(({ key }, turn) => [key, { kind: 'assistant-step', location: { kind: 'turn', turn: { turn } } }]));
  function NativeFlow({ entries }) {
    return entries.map(({ key }) => <div key={key} data-chat-flow-key={key}>
      {key === message.id ? <MessageList messages={[message]} officialNode layoutMode="roleplay"
        seat={{ item: message, index: 20, rowProps: true, spacingAfter: 10 }} /> : <div style={{ height: 200 }}>{key}</div>}
    </div>);
  }
  window.addEventListener('message', event => {
    if (!hold || event.data?.type !== 'eleckoi:frontend-ready') return;
    event.stopImmediatePropagation();
    held = { source: event.source, data: event.data };
  }, true);
  root.render(<MainPageContext.Provider value={view}><OfficialMarkdownProvider component={MarkdownText}>
    <RichMessageRenderProvider messages={[message]} enabled={managed} floorLimit={1}>
      <section className="chat-panel view-chat layout-roleplay" style={{ height: '100vh' }}>
        <div className="message-area layout-roleplay"><div data-conversation-scroll="" data-chat-scroll=""
          style={{ height: 500, overflow: 'auto', overflowAnchor: 'none' }}>
          <div data-chat-column=""><div data-slot="eleckoi.roleplay.chat.flow">
            <Flow entries={entries} useChat={select => select({ nodes })} renderSlot={() => null} NativeFlow={NativeFlow} />
          </div></div>
        </div></div>
      </section>
    </RichMessageRenderProvider>
  </OfficialMarkdownProvider></MainPageContext.Provider>);
  const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
  const until = async (check, phase) => {
    const deadline = performance.now() + 5000;
    while (!check()) {
      if (performance.now() > deadline) throw new Error('Timed out waiting for ' + phase);
      await tick();
    }
    await tick();
  };
  const row = (index = 20) => document.querySelector('[data-chat-flow-key="entry-' + index + '"]');
  const frame = () => row().querySelector('iframe');
  const height = () => row().getBoundingClientRect().height;
  const below = () => row(22).getBoundingClientRect().top;
  const settled = () => row().querySelector('.rich-message-staging[aria-hidden="false"] iframe');
  await until(() => row(), 'initial history');
  const scroll = document.querySelector('[data-conversation-scroll]');
  scroll.scrollTop = 4000;
  await until(settled, 'initial card');
  const initial = height(), transitions = [];
  for (const [edge, nextHeight] of [['bottom', 1800], ['top', 1800], ['bottom', 1200], ['top', 1800]]) {
    const previous = frame();
    if (!previous) throw new Error('Card left the window unexpectedly: ' + JSON.stringify({ native, managed, edge, transitions }));
    scroll.scrollTop = edge === 'bottom' ? scroll.scrollHeight : 0;
    await until(() => row().hasAttribute('data-roleplay-window-placeholder') && !previous.isConnected, 'unmount');
    const heights = [height()];
    // Identical reloads must hold even without browser scroll anchoring. For
    // real size changes use the normal reading mode of the official scroller.
    scroll.style.overflowAnchor = nextHeight === window.cardHeight ? 'none' : 'auto';
    window.cardHeight = nextHeight;
    hold = true;
    held = null;
    scroll.scrollTop += below() - scroll.getBoundingClientRect().top - 100;
    const target = below();
    await until(() => held && frame(), 'delayed card');
    heights.push(height());
    const loading = below();
    hold = false;
    window.dispatchEvent(new MessageEvent('message', held));
    await until(settled, 'reload');
    heights.push(height());
    const drift = Math.max(Math.abs(loading - target), Math.abs(below() - target));
    const current = frame();
    for (let i = 0; i < 5; i++) { scroll.scrollTop -= 4; await tick(); }
    transitions.push({ heights, drift, nextHeight, reloaded: previous !== current, sameFrame: current === frame() });
  }
  return { initial, transitions };
};

window.renderPresentation = ({ enabled = false, native = false, key = 'first', source, layoutMode = 'roleplay', role = 'assistant' } = {}) => {
  nativeVariables = { counter: 7 };
  const narrative = Array.from({ length: 18 }, (_, index) => `Synthetic narrative paragraph ${index}.`).join('\n\n');
  const message = { id: 'synthetic-message', conversationId: key, role, status: 'complete',
    content: role === 'user' ? '[ACTION]' : narrative + '\n\n[TOP]\n\n[MIDDLE]\n\n[BOTTOM]' };
  message.displayContent = source ? decorateRichDisplayReplacement(source) : narrative + ['TOP', 'MIDDLE', 'BOTTOM'].map(name => decorateRichDisplayReplacement(
    `<!doctype html><html><head>${native ? '<meta name="eleckoi-author-api" content="0.1.0">' : ''}
    <style>html,body{margin:0;padding:0}.card{height:600px;background:#123456;color:#fff}</style></head>
    <body><section class="card">Synthetic ${name} card${!native && name === 'BOTTOM' ? '<output data-native-variable></output>' : ''}</section>
    ${!native && name === 'BOTTOM' ? `<script type="module">
      window.syntheticModuleOrder = ['first'];
      document.addEventListener('DOMContentLoaded', () => syntheticModuleOrder.push('dom-ready'));
      await errorCatched(async () => {
        await waitGlobalInitialized('Mvu');
        const render = () => { document.querySelector('[data-native-variable]').textContent = String(getAllVariables().stat_data.counter); };
        render(); eventOn(Mvu.events.VARIABLE_UPDATE_ENDED, render);
      })();
      await new Promise(() => {});
    </script><script type="module">syntheticModuleOrder.push('second')</script>` : ''}</body></html>`)).join('\n');
  root.render(<MainPageContext.Provider value={view}><OfficialMarkdownProvider component={MarkdownText}>
    <section className={`chat-panel view-chat layout-${layoutMode}${layoutMode === 'agent' ? ' assistant-bubble-enabled' : ''}`}
      style={{ height: '100vh', '--chat-composer-card-max-width': '900px' }}>
      <div className="chat-conversation-body"><div className={`message-area layout-${layoutMode}`} data-conversation-scroll="">
        <div className="chat-transcript-region">
          <RichMessageRenderProvider key={key} messages={[message]} enabled={enabled} floorLimit={1}>
            <MessageBubble message={message} layoutMode={layoutMode} />
          </RichMessageRenderProvider>
        </div>
        <div className="chat-composer-region" data-composer-seat=""><textarea aria-label="Synthetic composer" /></div>
      </div></div>
    </section>
  </OfficialMarkdownProvider></MainPageContext.Provider>);
};
