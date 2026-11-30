import { useProductTranslation } from "../../../app/i18n/ProductLocaleContext.jsx";
import { ELECKOI_FAILURE_CODES } from "@shared/contracts/errors/codes";
import { DesktopError } from "@shared/foundation/DesktopError";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  createChat as createChatSession,
  deleteChat,
  deleteChatMessagesFrom,
  editChatMessage,
  getChat,
  mapChatDetails,
  mapConversations,
  regenerateChatMessage,
  selectChatOpening,
  updateChatOpening,
} from "../api/chatApi.js";
import { useChatInputFiles } from './useChatInputFiles.js';
import { LOG_ACTIONS, runLoggedAction } from '../../../utils/logAction.js';
import {
  createEmptyChatCharacter,
  normalizeChatItemCharacter,
  normalizeChatCharacter,
  withLatestCharacter,
} from "../model/chatCharacter.js";
import {
  applyLatestCharactersToSessions,
  collapseSessionsByCharacter,
  createCharacterLookup,
  currentChatTitle,
  filterHiddenConversationEntries,
  filterConversationSessions,
  selectSessionForCharacter,
  sortSessionsByPinned,
} from "../model/chatSessionView.js";
import { findRegenerateBranchUserIndex } from "../model/chatRegeneration.js";
import { useConversationListPreferences } from "./useConversationListPreferences.js";
import { useActiveChatModel } from "./useActiveChatModel.js";
import { useConversationMessages } from "./useConversationMessages.js";
import { useChatHistoryPaging } from "./useChatHistoryPaging.js";
import { useExternalChatRuns } from "./useExternalChatRuns.js";
import { useChatInputImages } from "./useChatInputImages.js";
import { getErrorMessage, isAbortError, runChatMessageSend, stopChatMessageSend, throwIfAborted } from "./chatMessageSend.js";
import { failureAlreadyPublished } from "../../../utils/swallowedFailure.js";

const EMPTY_CATALOG = { status: "loading", items: [], error: "" };
const EMPTY_DETAILS = { id: "", status: "idle", details: null, error: "" };
const EMPTY_STREAM = { id: "", status: "idle", content: "", process: [] };
const subscribeEmptyCatalog = () => () => {};
const getEmptyCatalog = () => EMPTY_CATALOG;
const EMPTY_CHAT = { details: EMPTY_DETAILS, stream: EMPTY_STREAM };
const getEmptyChat = () => EMPTY_CHAT;

export function useChatSessions({ conversations, persona, characters, modelConfigs, language, setStatus, setActiveSectionState, notify }) {
  const tUi = useProductTranslation();
  const catalog = useSyncExternalStore(
    conversations?.subscribe || subscribeEmptyCatalog,
    conversations?.getSnapshot || getEmptyCatalog,
  );
  const chatSnapshot = useSyncExternalStore(
    conversations ? conversations.subscribeChat : subscribeEmptyCatalog,
    conversations ? conversations.getChatSnapshot : getEmptyChat,
    conversations ? conversations.getChatSnapshot : getEmptyChat,
  );
  const detailsSnapshot = chatSnapshot.details || EMPTY_DETAILS;
  const streamSnapshot = chatSnapshot.stream || EMPTY_STREAM;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  useEffect(() => {
    if (!conversations || catalog.status !== "error" || !catalog.error) return;
    setStatus(catalog.error);
    notifyRef.current?.("error", catalog.error);
  }, [catalog.error, catalog.status, conversations, setStatus]);
  useEffect(() => {
    if (!conversations || detailsSnapshot.status !== "error" || !detailsSnapshot.error) return;
    setStatus(detailsSnapshot.error);
    notifyRef.current?.("error", detailsSnapshot.error);
  }, [conversations, detailsSnapshot.error, detailsSnapshot.status, setStatus]);
  const sessions = useMemo(() => mapConversations(catalog.items), [catalog.items]);
  const [sessionId, setSessionId] = useState(() => conversations?.getDetailsSnapshot()?.id || "");
  const preferredSessionByCharacterRef = useRef(new Map());
  const [selectionReady, setSelectionReady] = useState(false);
  const [selectionRevision, setSelectionRevision] = useState(0);
  const loadGenerationRef = useRef(0);
  const [isSwitchingChat, setIsSwitchingChat] = useState(false);
  const [conversationTransitionRevision, setConversationTransitionRevision] = useState(0);
  const [input, setInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const requestsRef = useRef(new Set());
  const [, updateRequests] = useState(0);
  // Request ownership follows the conversation, independently of the selected
  // view. Only live requests are retained; settling one releases its reference.
  const requestRef = useMemo(() => {
    const existing = [...requestsRef.current].find(ref => ref.current?.conversationId === sessionId);
    if (existing) return existing;
    let current = null;
    const ref = {
      get current() { return current; },
      set current(value) {
        current = value;
        if (value) requestsRef.current.add(ref);
        else requestsRef.current.delete(ref);
        updateRequests(revision => revision + 1);
      },
    };
    return ref;
  }, [sessionId]);
  const liveRun = Boolean(conversations && streamSnapshot.id === sessionId
    && streamSnapshot.status === "running" && streamSnapshot.runId);
  // The DSH stream is the source of truth for the running assistant row. It
  // must be visible during an ordinary send as well as after a restored run;
  // A local request also covers image preparation and durable settlement.
  const restoredRun = liveRun;
  const chatBusy = Boolean(requestRef.current && requestRef.current.sending !== false) || liveRun;
  const setIsSending = sending => {
    if (!requestRef.current) return;
    requestRef.current.sending = sending;
    updateRequests(revision => revision + 1);
  };
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyDeletionRef = useRef(null);
  const [chatCharacter, setChatCharacter] = useState(() => createEmptyChatCharacter());

  const {
    pinnedIds,
    hiddenCharacterIds,
    togglePinChat: togglePinnedChat,
    unpinChat,
    hideCharacterEntry,
    restoreCharacterEntry,
  } = useConversationListPreferences();
  const { modelConfig, modelSelection, selectChatModel } = useActiveChatModel({
    conversations, conversationId: sessionId, modelConfigs, setStatus,
  });
  const {
    inputImages, inputImagesRef, modelSupportsImages, addInputImages, removeInputImage, clearInputImages,
  } = useChatInputImages({ modelConfig, isSending: chatBusy });
  const { inputFiles, inputFilesRef, filesUploading, fileUploadProgress, addInputFiles, removeInputFile, clearInputFiles, discardInputFiles } = useChatInputFiles({
    conversationId: sessionId,
    conversations,
  });
  const {
    messages,
    displayedMessages,
    setMessages,
    setMessagesWithScroll,
    reconcileMessages,
    prependMessages,
    historyPage,
    requestScrollToEnd,
    scrollRequest,
    scrollRef,
  } = useConversationMessages();
  // ConversationCatalog projects both live and settled DSH nodes atomically.
  // The renderer must not build a second transcript from the stream snapshot.

  const { isLoadingOlderMessages, loadOlderMessages } = useChatHistoryPaging({
    sessionId,
    historyPage,
    prependMessages,
    reconcileMessages,
    setStatus,
    conversations,
  });

  const characterLookup = useMemo(() => createCharacterLookup(characters), [characters]);
  const displaySessions = useMemo(() => applyLatestCharactersToSessions(sessions, characterLookup), [characterLookup, sessions]);
  const sortedSessions = useMemo(() => sortSessionsByPinned(displaySessions, pinnedIds), [displaySessions, pinnedIds]);
  const conversationSessions = useMemo(() => collapseSessionsByCharacter(
    sortedSessions,
    sessionId,
    conversations?.preferredSessions || preferredSessionByCharacterRef.current,
  ), [conversations, sessionId, sortedSessions]);
  const visibleConversationSessions = useMemo(
    () => filterHiddenConversationEntries(conversationSessions, hiddenCharacterIds),
    [conversationSessions, hiddenCharacterIds],
  );
  const filteredSessions = useMemo(
    () => filterConversationSessions(visibleConversationSessions, keyword),
    [keyword, visibleConversationSessions],
  );
  const currentTitle = useMemo(
    () => currentChatTitle(displaySessions, sessionId, chatCharacter),
    [chatCharacter.assistant_name, chatCharacter.character_name, displaySessions, sessionId],
  );

  useEffect(() => {
    if (!conversations || !selectionReady) return;
    void conversations.saveSelection({
      active_conversation_id: sessionId,
      preferred_sessions: Object.fromEntries(preferredSessionByCharacterRef.current),
    }).catch((error) => {
      notifyRef.current?.("error", getErrorMessage(error, tUi("保存当前聊天记录失败")));
    });
  }, [conversations, selectionReady, selectionRevision, sessionId]);

  function rememberPreferredSession(characterId, id) {
    if (!characterId || !id) return;
    if (preferredSessionByCharacterRef.current.get(characterId) !== id) {
      preferredSessionByCharacterRef.current.set(characterId, id);
      setSelectionRevision((value) => value + 1);
    }
    conversations?.rememberSession?.(characterId, id);
  }

  function forgetPreferredSession(characterId, id) {
    if (!characterId || preferredSessionByCharacterRef.current.get(characterId) !== id) return;
    preferredSessionByCharacterRef.current.delete(characterId);
    conversations?.forgetSession?.(characterId, id);
    setSelectionRevision((value) => value + 1);
  }

  function normalizeLatestChatCharacter(chat) {
    return normalizeChatItemCharacter(withLatestCharacter(chat || {}, characterLookup));
  }

  function replaceChatMessages(chat, behavior = null) {
    const nextMessages = chat?.messages || [];
    if (conversations && chat?.id && conversations.getDetailsSnapshot().id !== chat.id) {
      conversations.activate(chat.id);
      void conversations.refreshDetails().catch(failureAlreadyPublished);
    }
    setMessagesWithScroll(nextMessages, behavior, {
      hasMore: chat?.messages_has_more,
      beforeSequence: chat?.messages_before_sequence,
    });
  }

  function reconcileChatMessages(chat, options = {}) {
    const nextMessages = chat?.messages || [];
    reconcileMessages(nextMessages, {
      hasMore: chat?.messages_has_more,
      beforeSequence: chat?.messages_before_sequence,
      preservePendingUser: requestRef.current?.pendingUserMessage,
    });
  }

  useEffect(() => {
    const details = detailsSnapshot.details;
    if (!conversations || !details || details.conversation.id !== sessionId) return;
    const chat = mapChatDetails(details);
    reconcileChatMessages(chat, {
      hasMore: chat?.messages_has_more,
      beforeSequence: chat?.messages_before_sequence,
    });
    const character = normalizeLatestChatCharacter(chat);
    setChatCharacter(current => Object.keys(current).length === Object.keys(character).length
      && Object.keys(character).every(key => current[key] === character[key]) ? current : character);
  }, [chatBusy, conversations, detailsSnapshot.details, sessionId]);

  async function readSessions() {
    if (!conversations) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
    return { items: mapConversations(await conversations.refresh()) };
  }

  async function loadSessions(preferredId = "") {
    const restoreGeneration = loadGenerationRef.current;
    let savedSelection = null;
    if (conversations) {
      try {
        savedSelection = await conversations.readSelection();
        if (restoreGeneration === loadGenerationRef.current) {
          for (const [characterId, id] of Object.entries(savedSelection?.preferred_sessions || {})) {
            if (characterId && id) rememberPreferredSession(characterId, id);
          }
        }
      } catch (error) {
        notifyRef.current?.("error", getErrorMessage(error, tUi("读取当前聊天记录失败")));
      }
    }
    const data = await readSessions();
    const items = data.items || [];
    try {
      if (restoreGeneration !== loadGenerationRef.current) return;
      const availableIds = new Set(items.map((item) => item.id));
      const targetId = [preferredId, savedSelection?.active_conversation_id, sessionId,
        conversations?.getDetailsSnapshot()?.id, items[0]?.id]
        .find((id) => id && availableIds.has(id)) || "";
      if (targetId) await loadChat(targetId, { restoreEntry: false });
      else {
        setSessionId("");
        setMessagesWithScroll([], "auto");
      }
    } catch (error) {
      setSessionId("");
      setMessagesWithScroll([], "auto");
      notifyRef.current?.("error", getErrorMessage(error, tUi("恢复当前聊天记录失败")));
    } finally {
      setSelectionReady(true);
    }
  }

  async function refreshSessionsOnly(options = {}) {
    await readSessions();
    if (!options.keepSection) setActiveSectionState("messages");
  }

  async function openHistory() {
    await readSessions();
    setHistoryOpen(true);
  }

  function closeHistory() {
    setHistoryOpen(false);
  }

  async function loadChat(sessionIdToLoad, options = {}) {
    clearInputImages();
    discardInputFiles();
    const loadGeneration = ++loadGenerationRef.current;
    const switching = sessionIdToLoad !== sessionId || Boolean(options.transition);
    if (switching) setIsSwitchingChat(true);
    const shouldBumpToTop = Boolean(options.bumpToTop);
    try {
      const data = await getChat(sessionIdToLoad, { model: conversations });
      if (!data || loadGeneration !== loadGenerationRef.current) return;
      if (data.chat.character_id) {
        rememberPreferredSession(data.chat.character_id, data.chat.id);
        if (options.restoreEntry !== false) restoreCharacterEntry(data.chat.character_id);
      }
      setSessionId(data.chat.id);
      replaceChatMessages(data.chat, "auto");
      setChatCharacter(normalizeLatestChatCharacter(data.chat));
      if (!options.keepSection) setActiveSectionState("messages");
      if (switching) setConversationTransitionRevision((value) => value + 1);
      setIsSwitchingChat(false);
      if (shouldBumpToTop) {
        const refresh = refreshSessionsOnly({ keepSection: true });
        if (options.keepSection) void refresh.catch(failureAlreadyPublished);
        else await refresh;
      }
    } finally {
      if (loadGeneration === loadGenerationRef.current) setIsSwitchingChat(false);
    }
  }

  async function openCharacterChat(role, options = {}) {
    const characterData = normalizeChatCharacter(role);
    const characterId = characterData.character_id;
    const characterName = characterData.assistant_name || characterData.character_name || tUi("未命名角色");
    if (!characterId) return;
    const selectionGeneration = ++loadGenerationRef.current;
    setIsSwitchingChat(true);
    clearInputImages();
    discardInputFiles();
    try {
      const data = await readSessions();
      if (selectionGeneration !== loadGenerationRef.current) return;
      const items = data.items || [];
      const preferredId = conversations?.preferredSession?.(characterId)
        || preferredSessionByCharacterRef.current.get(characterId)
        || (chatCharacter.character_id === characterId ? sessionId : "");
      const existing = selectSessionForCharacter(items, characterId, preferredId);
      if (existing?.id) {
        await loadChat(existing.id, { bumpToTop: true, transition: true, keepSection: options.keepSection });
        return;
      }
      const created = await createChatSession(characterName, characterData, { model: conversations });
      if (selectionGeneration !== loadGenerationRef.current) return;
      rememberPreferredSession(characterId, created.chat.id);
      restoreCharacterEntry(created.chat.character_id);
      setSessionId(created.chat.id);
      replaceChatMessages(created.chat, "auto");
      setChatCharacter(normalizeLatestChatCharacter(created.chat));
      setConversationTransitionRevision((value) => value + 1);
      setIsSwitchingChat(false);
      // The create command already refreshes the conversation directory.
      if (!options.keepSection) {
        await refreshSessionsOnly();
        setActiveSectionState("messages");
      }
    } catch (error) {
      const message = getErrorMessage(error, tUi("添加对话失败"));
      setStatus(message);
      notifyRef.current?.("error", message);
    } finally {
      if (selectionGeneration === loadGenerationRef.current) setIsSwitchingChat(false);
    }
  }

  function abortActiveRequest() {
    const activeRequest = requestRef.current;
    requestRef.current = null;
    activeRequest?.controller?.abort?.();
    if (activeRequest?.requestId && conversations) {
      conversations.cancelRequest(activeRequest.conversationId || sessionId, activeRequest.requestId).catch(failureAlreadyPublished);
    }
  }

  async function createChat() {
    if (!chatCharacter.character_id) {
      setStatus("请先从角色设定中双击角色进入聊天");
      return;
    }
    clearInputImages();
    discardInputFiles();
    const creationGeneration = ++loadGenerationRef.current;
    setIsSwitchingChat(true);
    const characterName = chatCharacter.assistant_name || chatCharacter.character_name || tUi("新对话");
    try {
      const created = await createChatSession(characterName, chatCharacter, { model: conversations });
      if (creationGeneration !== loadGenerationRef.current) return;
      const chat = created.chat;
      rememberPreferredSession(chatCharacter.character_id, chat.id);
      restoreCharacterEntry(chat.character_id);
      setSessionId(chat.id);
      replaceChatMessages(chat, "auto");
      setInput("");
      setChatCharacter(normalizeLatestChatCharacter(chat));
      setConversationTransitionRevision((value) => value + 1);
      setIsSwitchingChat(false);
      await refreshSessionsOnly();
      setStatus("新会话");
      setActiveSectionState("messages");
    } catch (error) {
      const message = getErrorMessage(error, tUi("新建会话失败"));
      setStatus(message);
      notifyRef.current?.("error", message);
    } finally {
      if (creationGeneration === loadGenerationRef.current) setIsSwitchingChat(false);
    }
  }

  async function selectOpening(message, openingId) {
    if (!sessionId || chatBusy || message?.id !== "opening" || !message.canChangeOpening || !openingId) return;
    try {
      const result = await selectChatOpening(sessionId, openingId, { model: conversations });
      replaceChatMessages(result.chat, "auto");
      setChatCharacter(normalizeLatestChatCharacter(result.chat));
      await refreshSessionsOnly({ keepSection: true });
    } catch (error) {
      setStatus(getErrorMessage(error, "切换开场白失败"));
    }
  }

  async function editOpening(message, replacementMessage) {
    if (!sessionId || chatBusy || message?.id !== "opening" || !message.canChangeOpening) return false;
    try {
      const result = await updateChatOpening(sessionId, replacementMessage, { model: conversations });
      replaceChatMessages(result.chat, "auto");
      setChatCharacter(normalizeLatestChatCharacter(result.chat));
      await refreshSessionsOnly({ keepSection: true });
      return true;
    } catch (error) {
      setStatus(getErrorMessage(error, "修改开场白失败"));
      return false;
    }
  }

  function clearActiveChat() {
    loadGenerationRef.current += 1;
    setIsSwitchingChat(false);
    abortActiveRequest();
    clearInputImages();
    discardInputFiles();
    conversations?.activate("");
    setSessionId("");
    setMessagesWithScroll([], "auto");
    setInput("");
    setChatCharacter(createEmptyChatCharacter());
    setStatus("就绪");
  }

  useEffect(() => {
    // Host-side deletion deactivates the catalog even when another window or
    // an authoring tool initiated it. Drop the local display selection too.
    if (conversations && sessionId && !detailsSnapshot.id && detailsSnapshot.status === "idle"
      && historyDeletionRef.current?.id !== sessionId) {
      clearActiveChat();
    }
  }, [conversations, detailsSnapshot.id, detailsSnapshot.status, sessionId]);

  function togglePinChat(chatId) {
    togglePinnedChat(chatId);
  }

  async function removeHistoryChat(chatId) {
    if (!chatId) return;
    // A local delete hands off to another history entry (or a fresh chat).
    // The model legitimately deactivates the deleted Session before that read finishes.
    const handoff = chatId === sessionId ? { id: chatId } : null;
    if (handoff) historyDeletionRef.current = handoff;
    try {
      await removeHistoryChatEntry(chatId);
    } finally {
      if (handoff && historyDeletionRef.current === handoff) {
        historyDeletionRef.current = null;
        const details = conversations?.getDetailsSnapshot();
        if (!details?.id && details?.status === "idle") clearActiveChat();
      }
    }
  }

  async function removeHistoryChatEntry(chatId) {
    const target = displaySessions.find((item) => item.id === chatId) || sessions.find((item) => item.id === chatId);
    const targetCharacterId = target?.character_id || "";
    const sameCharacterSessions = targetCharacterId ? displaySessions.filter((item) => item.character_id === targetCharacterId) : [];
    const remainingSameCharacterSessions = sameCharacterSessions
      .filter((item) => item.id !== chatId)
      .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    const shouldCreateReplacement = Boolean(targetCharacterId) && remainingSameCharacterSessions.length === 0;

    await runLoggedAction(LOG_ACTIONS.conversationDelete, () => deleteChat(chatId, { model: conversations }));
    unpinChat(chatId);
    forgetPreferredSession(targetCharacterId, chatId);

    if (shouldCreateReplacement) {
      const latestCharacter = characterLookup.get(targetCharacterId);
      const replacementCharacter = latestCharacter || normalizeChatCharacter({
        character_id: targetCharacterId,
        character_name: target?.character_name || chatCharacter.character_name || chatCharacter.assistant_name || tUi("新对话"),
        character_avatar: target?.character_avatar || chatCharacter.character_avatar || chatCharacter.assistant_avatar || "",
        assistant_name: target?.character_name || chatCharacter.assistant_name || chatCharacter.character_name || "新对话",
        assistant_avatar: target?.character_avatar || chatCharacter.assistant_avatar || chatCharacter.character_avatar || "",
      });
      const characterName = replacementCharacter.assistant_name || replacementCharacter.character_name || tUi("新对话");
      const created = await createChatSession(characterName, replacementCharacter, { model: conversations });
      rememberPreferredSession(targetCharacterId, created.chat.id);
      setSessionId(created.chat.id);
      replaceChatMessages(created.chat, "auto");
      setInput("");
      setChatCharacter(normalizeLatestChatCharacter(created.chat));
      setActiveSectionState("messages");
      await refreshSessionsOnly({ keepSection: true });
      return;
    }

    if (chatId === sessionId) {
      const nextSession = remainingSameCharacterSessions[0];
      if (nextSession?.id) {
        await loadChat(nextSession.id, { restoreEntry: false });
        await refreshSessionsOnly({ keepSection: true });
        return;
      }
      clearActiveChat();
    }
    await refreshSessionsOnly({ keepSection: true });
  }

  async function openChatWindow(chatId) {
    if (!chatId) return;

    const label = `chat-${String(chatId).replace(/[^a-zA-Z0-9-/:_]/g, "_")}`;
    const url = new URL(window.location.href);
    url.search = `?view=chat&chat=${encodeURIComponent(chatId)}`;
    window.open(url.toString(), label, "width=960,height=720");
    clearActiveChat();
  }

  function stopSend() {
    const generation = loadGenerationRef.current;
    const currentStatus = value => { if (generation === loadGenerationRef.current) setStatus(value); };
    const activeRequest = requestRef.current;
    if (activeRequest) {
      stopChatMessageSend({
        requestRef, setIsSending, setStatus: currentStatus, notify,
        cancelRequest: (requestId) => conversations.cancelRequest(activeRequest.conversationId || sessionId, requestId),
      });
      return;
    }
    if (restoredRun && streamSnapshot.runId && typeof conversations.cancelStream === "function") {
      void conversations.cancelStream(streamSnapshot.runId).then((cancelled) => {
        if (!cancelled) currentStatus("这次回复已结束");
      }).catch((error) => {
        const message = getErrorMessage(error, tUi("停止生成失败"));
        currentStatus(message);
        notify?.("error", message);
      });
      return;
    }
  }

  function sendMessage(event, inputOverride) {
    const generation = loadGenerationRef.current;
    const isCurrentConversation = () => generation === loadGenerationRef.current;
    const current = callback => (...args) => { if (isCurrentConversation()) return callback(...args); };
    return runChatMessageSend({
      event, input: inputOverride ?? input, inputImagesRef, inputFilesRef, isSending: chatBusy || filesUploading, modelConfig, modelSupportsImages, setStatus: current(setStatus),
      requestRef, setIsSending, sessionId, chatCharacter, setSessionId: current(setSessionId), replaceChatMessages: current(replaceChatMessages),
      setChatCharacter: current(setChatCharacter), normalizeLatestChatCharacter, refreshSessionsOnly, setInput: current(setInput),
      clearInputImages: current(clearInputImages), clearInputFiles: current(clearInputFiles),
      setMessages: current(setMessages), requestScrollToEnd: current(requestScrollToEnd), reconcileChatMessages: current(reconcileChatMessages),
      notify, restoreCharacterEntry, conversationModel: conversations, isCurrentConversation,
    });
  }

  async function deleteMessagesFrom(messageId) {
    if (!sessionId || !messageId || chatBusy) return false;
    try {
      const message = messages.find((item) => item.id === messageId);
      if (!message || !Number.isSafeInteger(message.sessionEventSeq)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, "找不到对应的 DSH 消息", { what: "聊天消息" });
      const result = await deleteChatMessagesFrom(sessionId, message, { model: conversations });
      replaceChatMessages(result.chat, "auto");
      setChatCharacter(normalizeLatestChatCharacter(result.chat));
      await refreshSessionsOnly({ keepSection: true });
      setStatus(`已删除 ${result.deletedMessageCount} 条消息`);
      return true;
    } catch (error) {
      setStatus(getErrorMessage(error, "删除消息失败"));
      return false;
    }
  }

  async function editMessage(message, replacementMessage) {
    if (!sessionId || !message?.id || chatBusy) return false;
    try {
      if (!Number.isSafeInteger(message.sessionEventSeq)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, "找不到对应的 DSH 消息", { what: "聊天消息" });
      const result = await editChatMessage(sessionId, message, replacementMessage, { model: conversations });
      replaceChatMessages(result.chat, "auto");
      conversations?.invalidateDetails(sessionId);
      setChatCharacter(normalizeLatestChatCharacter(result.chat));
      await refreshSessionsOnly({ keepSection: true });
      return true;
    } catch (error) {
      setStatus(getErrorMessage(error, "修改消息失败"));
      return false;
    }
  }

  async function regenerateReply(options = {}) {
    if (!sessionId || chatBusy) return;
    if (!modelConfig?.id || !modelConfig.model?.trim()) {
      const message = tUi("未配置可用的对话模型，请先前往“模型配置”添加模型和 API 密钥。");
      setStatus(message);
      notifyRef.current?.("error", message);
      return;
    }
    if (!conversations) {
      const message = tUi("DSH 聊天服务尚未就绪");
      setStatus(message);
      notifyRef.current?.("error", message);
      return;
    }
    const requestedTargetMessageId = String(options.targetMessageId || "").trim();
    const hasReplacementMessage = Object.prototype.hasOwnProperty.call(options, "replacementMessage");
    const replacementMessage = hasReplacementMessage ? String(options.replacementMessage || "").trim() : "";
    if (!requestedTargetMessageId) {
      setStatus(hasReplacementMessage ? "请选择要修改的输入" : "请选择要重新生成的 AI 回复");
      return;
    }
    if (hasReplacementMessage && !replacementMessage) {
      setStatus("输入不能为空");
      return;
    }

    const branchUserIndex = findRegenerateBranchUserIndex(messages, requestedTargetMessageId, hasReplacementMessage);
    if (branchUserIndex < 0) {
      const message = tUi(hasReplacementMessage ? "没有找到要修改的用户输入" : "没有找到这条回复对应的用户输入");
      setStatus(message);
      notifyRef.current?.("error", message);
      return;
    }
    const branchUser = messages[branchUserIndex];
    if (!Number.isSafeInteger(branchUser?.sessionEventSeq)) {
      const message = tUi("找不到这条输入对应的 DSH 消息");
      setStatus(message);
      notifyRef.current?.("error", message);
      return;
    }
    const targetMessageId = String(branchUser?.turnId || branchUser?.id || requestedTargetMessageId).trim();
    restoreCharacterEntry(chatCharacter.character_id);

    const controller = new AbortController();
    const generation = loadGenerationRef.current;
    const ownsView = () => generation === loadGenerationRef.current;
    const requestId = `regen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const activeRequest = { controller, requestId };
    activeRequest.conversationId = sessionId;
    requestRef.current = activeRequest;
    setStatus("正在重新生成...");
    requestScrollToEnd("auto", "regeneration");
    try {
      const payload = {
        target_message_id: targetMessageId,
        session_event_seq: branchUser.sessionEventSeq,
        replacement_message: hasReplacementMessage ? replacementMessage : null,
      };
      throwIfAborted(controller.signal);
      const result = await regenerateChatMessage(sessionId, payload, requestId, { model: conversations, signal: controller.signal });
      if (result.cancelled) {
        if (ownsView() && (requestRef.current === null || requestRef.current === activeRequest)) {
          replaceChatMessages(result.chat);
          conversations?.invalidateDetails(sessionId);
        }
        if (ownsView() && requestRef.current === activeRequest) setStatus("已停止");
        return;
      }
      if (!ownsView() || requestRef.current !== activeRequest) return;
      replaceChatMessages(result.chat);
      conversations?.invalidateDetails(sessionId);
      setChatCharacter(normalizeLatestChatCharacter(result.chat || {}));
      await refreshSessionsOnly({ keepSection: true });
      if (!ownsView() || requestRef.current !== activeRequest) return;
      setStatus("回复完成");
    } catch (error) {
      if (requestRef.current === activeRequest && !isAbortError(error)) {
        const message = getErrorMessage(error, tUi("重新生成失败"));
        setIsSending(false);
        if (ownsView()) setStatus(message);
        notify?.("error", message);
        if (!ownsView()) return;
        let reconciled = false;
        try {
          const durable = await getChat(sessionId, { model: conversations });
          if (ownsView() && requestRef.current === activeRequest) {
            replaceChatMessages(durable.chat);
            conversations?.invalidateDetails(sessionId);
            setChatCharacter(normalizeLatestChatCharacter(durable.chat || {}));
            reconciled = true;
          }
        } catch {
          // Preserve the original regeneration failure when durable refresh also fails.
        }
        if (!ownsView() || requestRef.current !== activeRequest) return;
        if (!reconciled) setStatus("重新生成失败，且无法刷新聊天记录");
      }
    } finally {
      if (requestRef.current === activeRequest) {
        requestRef.current = null;
      }
    }
  }

  useEffect(() => {
    if (!chatCharacter.character_id) return;
    const latest = characterLookup.get(chatCharacter.character_id);
    if (!latest) return;
    setChatCharacter((current) => {
      if (current.character_id !== latest.character_id) return current;
      const next = {
        ...current,
        character_name: latest.character_name,
        character_avatar: latest.character_avatar,
        assistant_name: latest.assistant_name,
        assistant_avatar: latest.assistant_avatar,
        assistant_square: latest.assistant_square,
        assistant_cover: latest.assistant_cover,
        opening: latest.opening,
        show_opening: latest.show_opening,
        chat_background: latest.chat_background,
        chat_background_opacity: latest.chat_background_opacity,
        chat_background_blur: latest.chat_background_blur,
        chat_background_scrim: latest.chat_background_scrim,
      };
      return Object.keys(next).some((key) => next[key] !== current[key]) ? next : current;
    });
  }, [chatCharacter.character_id, characterLookup]);

  useExternalChatRuns({ sessionId, conversations, setStatus,
    reconcileChatMessages, setChatCharacter, normalizeLatestChatCharacter, refreshSessionsOnly });

  return {
    sessions: displaySessions,
    sessionId,
    isSwitchingChat,
    conversationTransitionRevision,
    runtimeSessionId: detailsSnapshot.id === sessionId
      ? detailsSnapshot.details?.runtimeSessionId || detailsSnapshot.runtimeSessionId || '' : '',
    messages: displayedMessages,
    input,
    setInput,
    inputImages,
    inputFiles,
    filesUploading,
    fileUploadProgress,
    addInputImages,
    addInputFiles,
    removeInputImage,
    removeInputFile,
    keyword,
    setKeyword,
    isSending: chatBusy,
    filteredSessions,
    historyOpen,
    visibleConversationSessions,
    pinnedIds,
    currentTitle,
    chatCharacter,
    modelSelection,
    selectChatModel,
    scrollRef,
    scrollRequest,
    hasOlderMessages: historyPage.hasMore,
    isLoadingOlderMessages,
    loadOlderMessages,
    loadSessions,
    refreshSessionsOnly,
    openHistory,
    closeHistory,
    loadChat,
    openCharacterChat,
    createChat,
    selectOpening,
    editOpening,
    clearActiveChat,
    sendMessage,
    stopSend,
    regenerateReply,
    editMessage,
    deleteMessagesFrom,
    togglePinChat,
    hideCharacterEntry,
    restoreCharacterEntry,
    removeHistoryChat,
    openChatWindow,
    abortActiveRequest,
  };
}
