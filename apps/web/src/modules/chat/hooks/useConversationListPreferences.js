import { useSyncExternalStore } from "react";
import { useDshDisplayPreferences } from "../../settings/index.js";
import {
  hideConversationEntry,
  normalizeConversationEntryIds,
  restoreConversationEntry,
} from "../model/chatSessionView.js";
import { failureAlreadyPublished } from "../../../utils/swallowedFailure.js";

const EMPTY_SNAPSHOT = Object.freeze({ ui: Object.freeze({}) });
const EMPTY_SUBSCRIBE = () => () => {};
const GET_EMPTY_SNAPSHOT = () => EMPTY_SNAPSHOT;

export function useConversationListPreferences() {
  const preferences = useDshDisplayPreferences();
  const snapshot = useSyncExternalStore(
    preferences?.subscribe || EMPTY_SUBSCRIBE,
    preferences?.getSnapshot || GET_EMPTY_SNAPSHOT,
  );
  const pinnedIds = normalizeConversationEntryIds(snapshot.ui?.pinned_chat_ids);
  const hiddenCharacterIds = normalizeConversationEntryIds(snapshot.ui?.hidden_message_character_ids);

  function updateIds(key, update) {
    return preferences?.updateUi((current) => ({
      ...current,
      [key]: update(normalizeConversationEntryIds(current?.[key])),
    }));
  }

  function togglePinChat(chatId) {
    const id = String(chatId || "").trim();
    if (!id) return;
    void updateIds("pinned_chat_ids", (items) => (
      items.includes(id) ? items.filter((item) => item !== id) : [id, ...items]
    ))?.catch(failureAlreadyPublished);
  }

  function unpinChat(chatId) {
    const id = String(chatId || "").trim();
    if (!id) return;
    void updateIds("pinned_chat_ids", (items) => items.filter((item) => item !== id))?.catch(failureAlreadyPublished);
  }

  function hideCharacterEntry(characterId) {
    if (!characterId) return;
    return updateIds("hidden_message_character_ids", (items) => hideConversationEntry(items, characterId));
  }

  function restoreCharacterEntry(characterId) {
    if (!characterId) return;
    void preferences?.updateUi((current) => {
      const hidden = normalizeConversationEntryIds(current.hidden_message_character_ids);
      if (!hidden.includes(characterId)) return current;
      return { ...current, hidden_message_character_ids: restoreConversationEntry(hidden, characterId) };
    }).catch(failureAlreadyPublished);
  }

  return {
    pinnedIds,
    hiddenCharacterIds,
    togglePinChat,
    unpinChat,
    hideCharacterEntry,
    restoreCharacterEntry,
  };
}
