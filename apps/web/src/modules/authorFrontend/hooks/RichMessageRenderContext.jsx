import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

const RichMessageRenderContext = createContext(null);
const RichMessageHeights = createContext(null);

/** The completed AI floors set the window for both user and AI cards. */
export function RichMessageRenderProvider({ messages, enabled, floorLimit, children }) {
  // ChatPanel keys this provider by conversation. Keep numbers and document keys
  // across row unmounts, never a document, iframe, or subscription. Only prune on
  // removals, not on each streaming update of the last message.
  const [heights] = useState(() => new Map());
  const previousLength = useRef(messages.length);
  useEffect(() => {
    if (messages.length < previousLength.current && heights.size) {
      const retained = new Set(messages.map(message => message.id));
      for (const id of heights.keys()) if (!retained.has(id)) heights.delete(id);
    }
    previousLength.current = messages.length;
  }, [messages.length, heights]);
  const [manualMessageId, setManualMessageId] = useState(null);
  const previousIds = useRef(new Set());
  const automaticIds = useMemo(() => {
    const ids = new Set();
    let remainingAssistantFloors = floorLimit;
    for (let index = enabled ? messages.length - 1 : -1; index >= 0; index--) {
      const message = messages[index];
      if (message.pending || message.status === 'streaming') continue;
      if (message.role === 'assistant') {
        if (remainingAssistantFloors === 0) break;
        remainingAssistantFloors -= 1;
      }
      ids.add(message.id);
    }
    if (ids.size === previousIds.current.size && [...ids].every(id => previousIds.current.has(id))) return previousIds.current;
    previousIds.current = ids;
    return ids;
  }, [messages, enabled, floorLimit]);
  useEffect(() => {
    if (manualMessageId !== null && (!enabled || automaticIds.has(manualMessageId)
      || !messages.some(message => message.id === manualMessageId))) setManualMessageId(null);
  }, [messages, enabled, automaticIds, manualMessageId]);
  const load = useCallback(id => setManualMessageId(id), []);
  const stop = useCallback(() => setManualMessageId(null), []);
  const value = useMemo(() => enabled ? ({ enabled, automaticIds, manualMessageId, load, stop }) : null,
    [enabled, automaticIds, manualMessageId, load, stop]);
  return <RichMessageHeights.Provider value={heights}>
    <RichMessageRenderContext.Provider value={value}>{children}</RichMessageRenderContext.Provider>
  </RichMessageHeights.Provider>;
}

export function useRichMessageHeight({ message, document, segmentId, textIndex = 0, rootIndex = 0 }) {
  const heights = useContext(RichMessageHeights);
  const { id, conversationId } = message;
  const { contentKey } = document;
  return useMemo(() => {
    const slot = JSON.stringify([conversationId, segmentId, textIndex, rootIndex]);
    const saved = heights?.get(id)?.get(slot);
    return {
      initial: contentKey && saved?.contentKey === contentKey ? saved.height : undefined,
      remember(height) {
        if (!heights || !contentKey) return;
        let cards = heights.get(id);
        if (!cards) heights.set(id, cards = new Map());
        cards.set(slot, { contentKey, height });
      },
    };
  }, [heights, id, conversationId, segmentId, textIndex, rootIndex, contentKey, document.source]);
}

export function useRichMessageRenderPermission(messageId) {
  const policy = useContext(RichMessageRenderContext);
  const automatic = !policy?.enabled || policy.automaticIds.has(messageId);
  return {
    managed: Boolean(policy?.enabled),
    active: automatic || policy.manualMessageId === messageId,
    manual: !automatic && policy.manualMessageId === messageId,
    load: () => policy?.load(messageId),
    stop: policy?.stop,
  };
}
