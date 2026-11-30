(() => {
  let port, stopped = false, retry;
  const post = message => {
    if (!port) return;
    try { port.postMessage(message); } catch { /* Native disconnect completes its pending commands. */ }
  };
  const diagnostic = entry => post({ diagnostic: entry });
  function connect() {
    const connected = browser.runtime.connectNative('eleckoi_page');
    port = connected;
    connected.onDisconnect.addListener(() => {
      if (port !== connected) return;
      port = null;
      if (!stopped) retry = setTimeout(connect, 250);
    });
    connected.onMessage.addListener(message => {
      if (port !== connected) return;
      if (message.command?.type === 'back') diagnostic({ kind: 'browser-command', id: message.id, command: 'back', stage: 'extension-received' });
      window.postMessage({ type: 'eleckoi:gecko-command', ...message }, location.origin);
    });
    if (document.readyState !== 'loading') post({ ready: true });
  }
  connect();
  document.addEventListener('DOMContentLoaded', () => post({ ready: true }), { once: true });
  window.addEventListener('pagehide', () => {
    stopped = true; clearTimeout(retry); port?.disconnect(); port = null;
  });
  window.addEventListener('pageshow', () => { if (stopped) { stopped = false; connect(); } });
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const message = event.data;
    if (message?.type === 'eleckoi:gecko-request' && typeof message.id === 'string') {
      let result;
      try { result = await browser.runtime.sendNativeMessage('eleckoi', { method: message.method, arguments: message.arguments }); }
      catch (error) { result = JSON.stringify({ success: false, error: String(error) }); }
      window.postMessage({ type: 'eleckoi:gecko-result', id: message.id, result }, location.origin);
    } else if (message?.type === 'eleckoi:gecko-command-result') {
      if (message.command === 'back') diagnostic({ kind: 'browser-command', id: message.id, command: 'back', stage: 'extension-result', success: message.success === true });
      post(message);
    } else if (message?.type === 'eleckoi:gecko-diagnostic' && message.entry && typeof message.entry === 'object') {
      diagnostic(message.entry);
    }
  });
})();
