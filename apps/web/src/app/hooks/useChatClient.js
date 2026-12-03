import { useProductTranslation } from "../i18n/ProductLocaleContext.jsx";
import { ELECKOI_FAILURE_CODES } from "@shared/contracts/errors/codes";
import { DesktopError } from "@shared/foundation/DesktopError";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChatSessions } from "../../modules/chat/index.js";
import { getModelMeta, useModelRuntime } from "../../modules/models/index.js";
import { usePersonaCharacters } from "../../modules/persona/index.js";
import { failureAlreadyPublished } from "../../utils/swallowedFailure.js";

export function useChatClient({ conversations, characters: characterCatalog, models: modelCatalog, persona: personaModel, navigation } = {}) {
  const tUi = useProductTranslation();
  const [localActiveSection, setLocalActiveSection] = useState("messages");
  const activeSection = navigation ? navigation.selectedPanelId || "messages" : localActiveSection;
  const setActiveSectionState = useCallback((section) => {
    if (navigation) navigation.selectPanel(section);
    else setLocalActiveSection(section);
  }, [navigation]);
  const [meta, setMeta] = useState(null);
  const [status, setStatus] = useState(tUi("就绪"));
  const [notice, setNotice] = useState(null);
  const noticeSequence = useRef(0);

  // `failure` 是可选的结构化失败（`resolveFailure` 的产物）：错误对话框要显示码与详情，
  // 只给一句话会把码丢掉。
  function notify(type, message, failure = null) {
    const id = ++noticeSequence.current;
    setNotice({ id, type, message, failure });
    // Official Toast owns its hold, fade and completion; errors remain until dismissed.
  }

  const dismissNotice = useCallback(() => setNotice(null), []);

  const {
    modelConfigs,
    modelOptionsByKey,
    loadModelOptions,
  } = useModelRuntime({ modelCatalog, setStatus });
  const language = meta?.defaults?.language || "zh-CN";
  const chatModelConfigs = useMemo(
    () => (modelConfigs || []).filter((config) => Array.isArray(config.model_options) && config.model_options.length),
    [modelConfigs],
  );
  const {
    persona,
    characters,
    selectedCharacterId,
    loadPersona,
    loadCharacters,
    importPreparedCharacters,
    prepareCharacterImports,
    discardCharacterImports,
    saveCharacterGroups,
    updateCharacter,
    selectCharacter,
    createCharacter,
    deleteCharacterIds: deletePersonaCharacterIds,
    updateUserProfile,
  } = usePersonaCharacters({ characterCatalog, personaModel, setStatus, setActiveSectionState, notify });
  const chatSessions = useChatSessions({
    conversations,
    persona,
    characters,
    modelConfigs: chatModelConfigs,
    language,
    setStatus,
    setActiveSectionState,
    notify,
  });
  const latestChatCharacter = useMemo(
    () => (characters.items || []).find((item) => item.id === chatSessions.chatCharacter?.character_id) || null,
    [characters.items, chatSessions.chatCharacter?.character_id],
  );
  const chatBackgroundCharacter = useMemo(() => {
    if (latestChatCharacter) return latestChatCharacter;
    return {
      id: chatSessions.chatCharacter?.character_id || "",
      name: chatSessions.chatCharacter?.assistant_name || chatSessions.chatCharacter?.character_name || "",
      avatar: chatSessions.chatCharacter?.assistant_avatar || chatSessions.chatCharacter?.character_avatar || "",
      squareImage: chatSessions.chatCharacter?.assistant_square || "",
      coverImage: chatSessions.chatCharacter?.assistant_cover || "",
      chatBackground: chatSessions.chatCharacter?.chat_background || "",
      chatBackgroundOpacity: chatSessions.chatCharacter?.chat_background_opacity ?? 0.72,
      chatBackgroundBlur: chatSessions.chatCharacter?.chat_background_blur ?? 2,
      chatBackgroundScrim: chatSessions.chatCharacter?.chat_background_scrim ?? 0.5,
    };
  }, [chatSessions.chatCharacter, latestChatCharacter]);
  const chatPersona = useMemo(
    () => {
      const hasLatestCharacter = Boolean(latestChatCharacter);
      const latestPersona = latestChatCharacter?.persona || {};
      return {
        user_name: persona.user_name,
        user_avatar: persona.user_avatar,
        user_square: persona.user_square,
        user_portrait: persona.user_portrait,
        assistant_name: hasLatestCharacter
          ? latestPersona.assistant_name || latestChatCharacter?.name || ""
          : chatSessions.chatCharacter?.assistant_name || "",
        assistant_avatar: hasLatestCharacter
          ? latestPersona.assistant_avatar || latestChatCharacter?.avatar || ""
          : chatSessions.chatCharacter?.assistant_avatar || "",
        assistant_square: hasLatestCharacter
          ? latestPersona.assistant_square || latestChatCharacter?.squareImage || ""
          : chatSessions.chatCharacter?.assistant_square || "",
        assistant_cover: hasLatestCharacter
          ? latestPersona.assistant_cover || latestChatCharacter?.coverImage || ""
          : chatSessions.chatCharacter?.assistant_cover || "",
        opening: hasLatestCharacter ? latestPersona.opening || "" : chatSessions.chatCharacter?.opening || "",
        show_opening: hasLatestCharacter ? Boolean(latestPersona.show_opening) : Boolean(chatSessions.chatCharacter?.show_opening),
      };
    },
    [chatSessions.chatCharacter, latestChatCharacter, persona.user_avatar, persona.user_name, persona.user_portrait, persona.user_square],
  );

  function setActiveSection(section) {
    setActiveSectionState(section);
  }

  async function openCharacterChat(characterId, options) {
    const character = characters.items.find((item) => item.id === characterId);
    if (!character) return;
    const latestPersona = character.persona || {};
    await chatSessions.openCharacterChat({
      id: character.id,
      name: character.name || latestPersona.assistant_name || "未命名角色",
      avatar: latestPersona.assistant_avatar || character.avatar || "",
      assistant_name: latestPersona.assistant_name || character.name || "",
      assistant_avatar: latestPersona.assistant_avatar || character.avatar || "",
      assistant_square: latestPersona.assistant_square || character.squareImage || "",
      assistant_cover: latestPersona.assistant_cover || character.coverImage || "",
      opening: latestPersona.opening || "",
      show_opening: Boolean(latestPersona.show_opening),
      chat_background: character.chatBackground || "",
      chat_background_opacity: character.chatBackgroundOpacity ?? 0.72,
      chat_background_blur: character.chatBackgroundBlur ?? 2,
      chat_background_scrim: character.chatBackgroundScrim ?? 0.5,
    }, options);
  }

  async function updateChatBackground(patch) {
    const characterId = chatSessions.chatCharacter?.character_id;
    if (!characterId) throw new DesktopError(ELECKOI_FAILURE_CODES.statePrecondition, "请先选择一个角色。", { what: "选择一个角色" });
    const currentCharacter = characters.items.find((item) => item.id === characterId);
    if (!currentCharacter) throw new DesktopError(ELECKOI_FAILURE_CODES.characterNotFound, "没有找到当前角色卡。", { what: "角色卡" });
    const saved = await updateCharacter({ ...currentCharacter, ...patch }, true, { skipApply: true });
    setStatus("聊天背景已保存");
    return saved.items.find((item) => item.id === characterId) || currentCharacter;
  }

  async function deleteCharacterIds(characterIds) {
    const ids = [...new Set((characterIds || []).filter(Boolean))];
    if (!ids.length) return null;
    const saved = await deletePersonaCharacterIds(ids);
    await chatSessions.refreshSessionsOnly({ keepSection: true });
    if (ids.includes(chatSessions.chatCharacter?.character_id)) {
      chatSessions.clearActiveChat();
    }
    return saved;
  }

  async function loadMeta() {
    const [data] = await Promise.all([getModelMeta(), modelCatalog.refresh()]);
    setMeta(data);
  }

  useEffect(() => {
    const initialChatId = new URLSearchParams(window.location.search).get("chat") || "";
    loadMeta().catch((error) => setStatus(error.message));
    loadPersona()
      .then(() => loadCharacters())
      .catch((error) => setStatus(error.message));
    chatSessions.loadSessions(initialChatId).catch(failureAlreadyPublished);
    return () => {
      chatSessions.abortActiveRequest();
    };
  }, []);

  return {
    activeSection,
    setActiveSection,
    selectedCharacterId,
    meta,
    persona,
    characters,
    modelConfigs,
    chatModelConfigs,
    modelOptionsByKey,
    selectedChatModelConfigId: chatSessions.modelSelection.configId,
    selectedChatModel: chatSessions.modelSelection.model,
    selectChatModel: chatSessions.selectChatModel,
    sessions: chatSessions.sessions,
    sessionId: chatSessions.sessionId,
    isSwitchingChat: chatSessions.isSwitchingChat,
    conversationTransitionRevision: chatSessions.conversationTransitionRevision,
    runtimeSessionId: chatSessions.runtimeSessionId,
    messages: chatSessions.messages,
    input: chatSessions.input,
    setInput: chatSessions.setInput,
    inputImages: chatSessions.inputImages,
    inputFiles: chatSessions.inputFiles,
    filesUploading: chatSessions.filesUploading,
    fileUploadProgress: chatSessions.fileUploadProgress,
    addInputImages: chatSessions.addInputImages,
    addInputFiles: chatSessions.addInputFiles,
    removeInputImage: chatSessions.removeInputImage,
    removeInputFile: chatSessions.removeInputFile,
    keyword: chatSessions.keyword,
    setKeyword: chatSessions.setKeyword,
    isSending: chatSessions.isSending,
    status,
    notice,
    notify,
    dismissNotice,
    language,
    chatPersona,
    chatBackgroundCharacter,
    chatCharacter: chatSessions.chatCharacter,
    filteredSessions: chatSessions.filteredSessions,
    visibleConversationSessions: chatSessions.visibleConversationSessions,
    historyOpen: chatSessions.historyOpen,
    pinnedIds: chatSessions.pinnedIds,
    currentTitle: chatSessions.currentTitle,
    scrollRef: chatSessions.scrollRef,
    scrollRequest: chatSessions.scrollRequest,
    hasOlderMessages: chatSessions.hasOlderMessages,
    isLoadingOlderMessages: chatSessions.isLoadingOlderMessages,
    loadOlderMessages: chatSessions.loadOlderMessages,
    createChat: chatSessions.createChat,
    clearActiveChat: chatSessions.clearActiveChat,
    refreshSessionsOnly: chatSessions.refreshSessionsOnly,
    openHistory: chatSessions.openHistory,
    closeHistory: chatSessions.closeHistory,
    loadChat: chatSessions.loadChat,
    sendMessage: chatSessions.sendMessage,
    stopSend: chatSessions.stopSend,
    regenerateReply: chatSessions.regenerateReply,
    editMessage: chatSessions.editMessage,
    deleteMessagesFrom: chatSessions.deleteMessagesFrom,
    branchFromMessage: chatSessions.branchFromMessage,
    branching: chatSessions.branching,
    selectOpening: chatSessions.selectOpening,
    editOpening: chatSessions.editOpening,
    updateUserProfile,
    importPreparedCharacters,
    prepareCharacterImports,
    discardCharacterImports,
    saveCharacterGroups,
    selectCharacter,
    openCharacterChat,
    updateChatBackground,
    createCharacter,
    deleteCharacterIds,
    loadModelOptions,
    togglePinChat: chatSessions.togglePinChat,
    hideCharacterEntry: chatSessions.hideCharacterEntry,
    restoreCharacterEntry: chatSessions.restoreCharacterEntry,
    removeHistoryChat: chatSessions.removeHistoryChat,
    openChatWindow: chatSessions.openChatWindow,
  };
}
