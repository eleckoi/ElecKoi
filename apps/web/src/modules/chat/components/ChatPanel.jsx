import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { createSnapshotStore, shallowEqual } from '@deepseek-ai/dsh-client-store';
import { useProductTranslation } from "../../../app/i18n/ProductLocaleContext.jsx";
import { ELECKOI_FAILURE_CODES } from "@shared/contracts/errors/codes";
import { DesktopError } from "@shared/foundation/DesktopError";
import { RoleplayInputMenu } from "./RoleplayInputMenu.jsx";
import { useConversationWidthPreference } from '../hooks/useConversationWidthPreference.js';
import { PinnedAvatar } from "./PinnedAvatar.jsx";
import { AgentProcessDialog } from "./AgentProcessDialog.jsx";
import { AgentProcessStatus } from "./AgentProcessStatus.jsx";
import { OfficialProcessNode } from "./OfficialProcessNode.jsx";
import { liveProcessPresentation } from "../model/agentProcessPresentation.js";
import { officialProcessPart, officialProcessTurn } from '../model/officialProcessNodes.js';
import { VariableViewerDialog } from "./VariableViewerDialog.jsx";
import { RequestPreviewDialog } from "./RequestPreviewDialog.jsx";
import { AgentToolsDialog } from "./AgentToolsDialog.jsx";
import { NativeScriptPanel } from "../../scripts/index.js";
import { openCharacterEditorWindow } from '../../persona/index.js';
import { MessageBubble } from "../../../ui/messages/MessageBubble.jsx";
import { ConfirmationDialog } from "../../../ui/ui/ConfirmationDialog.jsx";
import logoIcon from "../../../assets/eleckoi-app-icon.png";
import { DshNewChatIcon } from "../../../ui/icons/dshComposerIcons.jsx";
import { createContext, lazy, memo, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  chatDisplayCssVariables,
  roleplayFloorNumbers,
  resolveRoleplayStyle,
  roleplayStyleCssVariables,
  chatTextColorCssVariables,
  resolveChatWallpaper,
  messageFloorNumber,
  resolveChatAvatar,
  resolveChatAvatarShape,
  resolveChatDisplayProfile,
} from "../../appearance/index.js";
import { findLatestRegenerateTargetMessageId } from "../model/chatRegeneration.js";
import { retainRoleplaySeatIndex, roleplayAnswerForTurn, selectRoleplayChatSeat, selectRoleplayPendingInput } from "../model/chatViewSeats.js";
import { revealChatFile } from "../api/chatApi.js";
import { MainPageContext } from '../../../app/windows/MainPageContext.jsx';
import { DshEntryActionsMenu } from '../../../ui/ui/DshEntryActionsMenu.jsx';
import { CharacterFrontendView, RichMessageRenderProvider } from '../../authorFrontend/index.js';
import { DEFAULT_CHAT_DISPLAY_PREFERENCES, RICH_MESSAGE_FLOOR_RANGE } from '@shared/contracts/settings/schemas';
import '../styles/roleplay-style.css';

const noAuthorSubscription = () => () => {};
const noAuthorRuntime = () => null;
const emptyAuthorUi = { buttons: [], panel: null };
const noAuthorUi = () => emptyAuthorUi;
const visibleMessage = new WeakMap();
const emptyMessages = [];
const RoleplayRowsContext = createContext(null);

function hasChatRow(message) {
  if (!visibleMessage.has(message)) visibleMessage.set(message, message.role !== 'assistant' || message.pending
    || Boolean(String(message.content || '').trim()) || Boolean(message.process?.length));
  return visibleMessage.get(message);
}

const TrajectoryView = lazy(() => import("./TrajectoryDialog.jsx").then((module) => ({
  default: module.TrajectoryView,
})));

// Streaming updates the transcript on every chunk. The header and its slot
// extensions only need to run again when their own inputs change.
const ChatHeader = memo(function ChatHeader({
  currentTitle, headerLeading, renderHeaderActions, renderHeaderUtilities, onCreateChat, renderRoleplaySlot,
  showViewTabs, viewTabs, activeView, selectView, renderEntryActions,
}) {
  const tUi = useProductTranslation();
  return (
    <header className="chat-header">
      <div className="chat-header-title-row">
        {headerLeading}
        <div className="chat-header-title-cluster">
          <h1>{currentTitle}</h1>
          {renderHeaderActions?.()}
        </div>
        <div className="chat-header-actions">
          {renderHeaderUtilities?.()}
          <Button data-dsh-control variant="ghost" className="chat-header-action chat-header-new" type="button" aria-label={tUi("新建对话")} title={tUi("新建对话")} onClick={onCreateChat}>
            <DshNewChatIcon size={16} />
          </Button>
          {renderRoleplaySlot?.("eleckoi.roleplay.conversation.header.corner", {})}
        </div>
      </div>
      {showViewTabs && <div className="chat-header-tabs" role="tablist" aria-label={tUi("对话视图")} data-conversation-tabs="">
        {viewTabs.map(view => <button key={view.id} type="button" role="tab" aria-selected={activeView === view.id} onClick={() => selectView(view.id)}>{view.label}</button>)}
        {renderEntryActions ? <DshEntryActionsMenu region="conversation" renderActions={renderEntryActions} /> : null}
      </div>}
    </header>
  );
});

export function ChatPanel({
  hasActiveChat,
  hasCharacters,
  currentTitle,
  headerLeading,
  submitOnEnter = true,
  conversationId,
  characterId,
  conversationModel,
  presetCatalog,
  persona,
  messages: providedMessages,
  messageView,
  input,
  isSending,
  onNotify,
  onCreateChat,
  onOpenHistory,
  onOpenChatBackground,
  wallpaper,
  onOpenPresetTools,
  onRegenerate,
  onDeleteMessages,
  onEditMessage,
  onBranchMessage,
  branching,
  onEditOpening,
  onSelectOpening,
  onGoCharacterSettings,
  scrollRef,
  scrollRequest,
  chatDisplay,
  runtimeSessionId = "",
  renderRoleplaySlot,
  renderRoleplaySlotChain,
  renderRoleplayMessage,
  dshComposerOwner,
  dshInputDock,
  dshConversation,
  renderConversationContent,
  isSwitchingChat = false,
}) {
  const tUi = useProductTranslation();
  const readMessages = messageView?.getSnapshot || (() => providedMessages);
  const messages = useSyncExternalStore(messageView?.subscribe || noAuthorSubscription, readMessages, readMessages);
  const widthPreference = useConversationWidthPreference();
  const [processSelection, setProcessSelection] = useState(null);
  const processOpenId = useRef(0);
  const [processTarget, setProcessTarget] = useState(null);
  const processMessage = processSelection?.message;
  const openProcess = useCallback(message => setProcessSelection({ id: ++processOpenId.current, message }), []);
  const closeProcess = useCallback(() => setProcessSelection(null), []);
  const dismissProcess = useCallback(() => {
    setProcessSelection(current => current === processSelection ? null : current);
  }, [processSelection]);
  useEffect(() => { closeProcess(); }, [conversationId, runtimeSessionId, closeProcess]);
  const [fallbackView, setFallbackView] = useState("chat");
  const activeView = dshConversation ? dshConversation.activeView : fallbackView;
  // An explicitly opened view keeps the tab row so the user can return to chat.
  const showViewTabs = chatDisplay?.conversation_view_tabs_enabled !== false || (activeView != null && activeView !== 'chat');
  const fallbackTabs = useMemo(() => [{ id: "chat", label: tUi("对话") }, { id: "trajectory", label: tUi("轨迹") }], [tUi]);
  const viewTabs = dshConversation?.tabs ?? fallbackTabs;
  const selectDshView = dshConversation?.selectView;
  const selectView = useCallback((id) => {
    setDeleteMode(false);
    setDeleteFromMessageId("");
    if (selectDshView) selectDshView(id);
    else setFallbackView(id);
  }, [selectDshView]);
  const [trajectoryRevision, setTrajectoryRevision] = useState(0);
  const [variablesOpen, setVariablesOpen] = useState(false);
  const [requestPreviewOpen, setRequestPreviewOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const loadImage = useMemo(() => Object.assign((id, image) => {
    if (!conversationModel) return Promise.reject(new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, 'DSH 图片服务尚未就绪。', { what: 'DSH 图片服务' }));
    return conversationModel.readImage(id, image);
  }, { peek: (id, image) => conversationModel?.peekImage(id, image) }), [conversationModel]);
  const regenerateImage = useCallback(image => {
    if (!conversationModel) return Promise.reject(new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, 'DSH 图片服务尚未就绪。', { what: 'DSH 图片服务' }));
    return conversationModel.regenerateImage(conversationId, image);
  }, [conversationModel, conversationId]);
  const openFile = useCallback((id, attachmentId, name) => {
    return revealChatFile(id, attachmentId, name, { model: conversationModel });
  }, [conversationModel]);
  const [deleteMode, setDeleteMode] = useState(false);
  const [deleteFromMessageId, setDeleteFromMessageId] = useState("");
  const [deletingMessages, setDeletingMessages] = useState(false);
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false);
  const [pinnedAvatar, setPinnedAvatar] = useState(null);
  const chatPanelRef = useRef(null);
  const pageView = useContext(MainPageContext);
  const chatWallpaper = wallpaper ?? resolveChatWallpaper({
    character: pageView?.chat?.chatBackgroundCharacter,
    persona: pageView?.chat?.chatPersona ?? persona,
    globalWallpaper: pageView?.appearance?.globalChatWallpaper,
  });
  const openCharacterEditor = pageView?.openCharacterEditor || openCharacterEditorWindow;
  const editChatCharacter = useCallback(() => openCharacterEditor(characterId), [openCharacterEditor, characterId]);
  const authorConnection = pageView?.characterConfiguration?.scriptRuntimeConnection;
  const nativeAuthorRuntime = useSyncExternalStore(authorConnection?.subscribe || noAuthorSubscription,
    authorConnection?.getSnapshot || noAuthorRuntime, noAuthorRuntime);
  const nativeAuthorUi = useSyncExternalStore(nativeAuthorRuntime?.subscribeUi || noAuthorSubscription,
    nativeAuthorRuntime?.getUiSnapshot || noAuthorUi, noAuthorUi);
  const nativeAuthorStatus = useSyncExternalStore(nativeAuthorRuntime?.subscribe || noAuthorSubscription,
    nativeAuthorRuntime?.getSnapshot || noAuthorRuntime, noAuthorRuntime);
  const authorPresentation = useRef();
  const authorActions = useRef();
  const messageActions = useRef();
  const canOpenBackground = Boolean(onOpenChatBackground);
  const canOpenHistory = Boolean(onOpenHistory);
  useLayoutEffect(() => {
    authorPresentation.current = { conversationId, title: currentTitle, messages, isGenerating: isSending, persona, chatDisplay };
    authorActions.current = { onOpenChatBackground, onOpenHistory };
    messageActions.current = { onEditMessage, onBranchMessage, onEditOpening, onSelectOpening, onRegenerate };
  });
  useLayoutEffect(() => {
    if (!nativeAuthorRuntime || !conversationModel || !conversationId) return undefined;
    const readDraft = () => conversationModel.readInputDraft(conversationId);
    const writeDraft = text => ({ text: conversationModel.writeInputDraft(conversationId, text) });
    const handlers = {
      'input.get': () => ({ text: readDraft() }),
      'input.set': params => writeDraft(params.text),
      'input.append': params => writeDraft(readDraft() + params.text),
      'input.clear': () => writeDraft(''),
      'input.send': () => ({ submitted: conversationModel.submitInput(conversationId) }),
      'presentation.current': () => authorPresentation.current,
      'ui.showProcess': params => {
        const message = authorPresentation.current.messages.find(value => value.id === params.id);
        if (!message) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, `显示消息不存在：${params.id}`, { what: '显示消息' });
        openProcess(message); return null;
      }
    };
    if (canOpenBackground) handlers['ui.openBackground'] = () => { authorActions.current.onOpenChatBackground(); return null; };
    if (canOpenHistory) {
      handlers['ui.openHistory'] = () => { authorActions.current.onOpenHistory(); return null; };
      handlers['chats.openHistory'] = handlers['ui.openHistory'];
    }
    return nativeAuthorRuntime.registerChatUi(conversationId, handlers);
  }, [nativeAuthorRuntime, conversationModel, conversationId, canOpenBackground, canOpenHistory, openProcess]);

  // The row can keep its memoized props while parent handlers still use the latest chat state.
  const rowActions = useMemo(() => ({
    edit: (...args) => messageActions.current.onEditMessage?.(...args),
    branch: (...args) => messageActions.current.onBranchMessage?.(...args),
    editOpening: (...args) => messageActions.current.onEditOpening?.(...args),
    selectOpening: (...args) => messageActions.current.onSelectOpening?.(...args),
  }), []);
  const selectOpening = onSelectOpening ? rowActions.selectOpening : undefined;
  const displayedMessages = useMemo(() => messages.filter(hasChatRow), [messages]);
  const regenerateFrom = useCallback(async (message) => {
    const result = await messageActions.current.onRegenerate?.(message);
    if (result !== false) setTrajectoryRevision((revision) => revision + 1);
    return result;
  }, []);
  const bindMessageScrollElement = useCallback((element) => {
    scrollRef.current?.classList.remove('message-area');
    element?.classList.add('message-area');
    scrollRef.current = element;
  }, [scrollRef]);

  useEffect(() => {
    setFallbackView("chat");
  }, [conversationId]);

  useEffect(() => {
    setDeleteMode(false);
    setDeleteFromMessageId("");
    setDeletingMessages(false);
    setDeleteConfirmationOpen(false);
  }, [conversationId]);

  useEffect(() => setPinnedAvatar(null), [conversationId]);

  useEffect(() => {
    if (!deleteMode || deleteConfirmationOpen) return undefined;
    const cancelDelete = (event) => {
      if (event.key !== "Escape" || deletingMessages) return;
      setDeleteMode(false);
      setDeleteFromMessageId("");
    };
    window.addEventListener("keydown", cancelDelete);
    return () => window.removeEventListener("keydown", cancelDelete);
  }, [deleteConfirmationOpen, deleteMode, deletingMessages]);

  const openingMessage = messages.find((item) => item.id === "opening" && item.openingOptions?.length > 1);
  useEffect(() => {
    if (!openingMessage?.canChangeOpening || isSending || deleteMode || String(input || "").length || processMessage) return undefined;
    const options = openingMessage.openingOptions || [];
    const selectedIndex = options.findIndex((item) => item.id === openingMessage.selectedOpeningId);
    const switchOpening = (event) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, button, [role="menu"]'))) return;
      const nextIndex = event.key === "ArrowLeft" ? selectedIndex - 1 : selectedIndex + 1;
      if (nextIndex < 0 || nextIndex >= options.length) return;
      event.preventDefault();
      const pagerButton = scrollRef.current?.querySelector(
        event.key === "ArrowLeft" ? ".has-opening-pager .opening-pager-prev" : ".has-opening-pager .opening-pager-next",
      );
      if (pagerButton instanceof HTMLButtonElement) {
        if (!pagerButton.disabled) pagerButton.click();
        return;
      }
      selectOpening?.(openingMessage, options[nextIndex].id);
    };
    window.addEventListener("keydown", switchOpening);
    return () => window.removeEventListener("keydown", switchOpening);
  }, [deleteMode, input, isSending, selectOpening, openingMessage, processMessage]);

  const { layout: layoutMode, profile } = useMemo(() => resolveChatDisplayProfile(chatDisplay), [chatDisplay]);
  const previousMessages = useRef();
  const floorNumbers = useMemo(() => {
    const previous = previousMessages.current;
    previousMessages.current = displayedMessages;
    retainRoleplaySeatIndex(displayedMessages, previous);
    return layoutMode === 'roleplay' ? roleplayFloorNumbers(displayedMessages, previous) : null;
  }, [layoutMode, displayedMessages]);
  const latestAssistantIndex = useMemo(() => displayedMessages.findLastIndex(message =>
    message.role === 'assistant' && !message.pending), [displayedMessages]);

  if (!hasActiveChat) {
    return (
      <section className="chat-panel chat-panel-empty-state" aria-label={tUi("未选择聊天")}>
        <div className="chat-empty-guide">
          <img src={logoIcon} alt="" draggable="false" />
          {hasCharacters ? (
            <>
              <strong>{tUi("选择一个角色开始聊天")}</strong>
              <span>{tUi("从左侧角色列表中打开一个角色后，这里会显示对话内容。")}</span>
            </>
          ) : (
            <>
              <strong>{tUi("还没有聊天角色")}</strong>
              <span>{tUi("先创建一个角色，再开始第一段对话。")}</span>
              <Button data-dsh-control variant="primary" type="button" onClick={onGoCharacterSettings}>{tUi("去创建角色")}</Button>
            </>
          )}
        </div>
      </section>
    );
  }

  const showChatActivity = activeView === "chat" && Boolean(runtimeSessionId) && !isSwitchingChat;
  const liveReply = showChatActivity
    ? displayedMessages.findLast(item => item.role === "assistant" && item.pending
      && item.runtimeSessionId === runtimeSessionId && item.process?.length)
    : null;
  const sessionRunning = showChatActivity && dshComposerOwner?.sessionId === runtimeSessionId
    && dshComposerOwner.session?.running === true;
  const liveProcess = liveProcessPresentation(liveReply?.process, tUi, sessionRunning);
  const roleplayStyle = resolveRoleplayStyle(chatDisplay);
  const avatarShape = resolveChatAvatarShape(layoutMode, profile?.avatar_shape || "portrait");
  const displayStyle = {
    ...chatDisplayCssVariables(layoutMode, profile),
    ...(layoutMode === 'roleplay' ? roleplayStyleCssVariables(roleplayStyle) : {}),
    ...chatTextColorCssVariables(chatDisplay?.text_colors),
  };
  const userAvatar = resolveChatAvatar(persona, "user", avatarShape);
  const assistantAvatar = resolveChatAvatar(persona, "assistant", avatarShape);
  const regenerateTargetMessageId = findLatestRegenerateTargetMessageId(messages);

  function enterDeleteMode(event) {
    event?.preventDefault();
    event?.stopPropagation();
    if (isSending || !displayedMessages.some((message) => message.id !== "opening")) return;
    closeProcess();
    setDeleteFromMessageId("");
    setDeleteMode(true);
  }

  function cancelDeleteMode() {
    if (deletingMessages) return;
    setDeleteMode(false);
    setDeleteFromMessageId("");
    setDeleteConfirmationOpen(false);
  }

  async function confirmDeleteMessages() {
    if (!deleteFromMessageId || deletingMessages) return;
    setDeletingMessages(true);
    const deleted = await onDeleteMessages?.(deleteFromMessageId);
    if (deleted !== false) {
      setTrajectoryRevision((revision) => revision + 1);
      setDeleteMode(false);
      setDeleteFromMessageId("");
      setDeleteConfirmationOpen(false);
    }
    setDeletingMessages(false);
  }

  const deleteFromIndex = displayedMessages.findIndex((message) => message.id === deleteFromMessageId);
  const selectedDeleteCount = deleteFromIndex < 0 ? 0 : displayedMessages.length - deleteFromIndex;

  const roleplayMenu = <RoleplayInputMenu
    key={conversationId}
    presetCatalog={presetCatalog}
    isSending={isSending}
    onCreateChat={onCreateChat}
    onOpenHistory={onOpenHistory}
    onOpenTools={() => setToolsOpen(true)}
    scriptButtons={nativeAuthorUi.buttons.filter(button => button.conversationId === conversationId)}
    scriptsReady={nativeAuthorStatus?.status === 'ready'}
    onRunScriptButton={key => { void nativeAuthorRuntime.invokeButton(key).catch(error => {
      if (nativeAuthorRuntime.getUiSnapshot().buttons.some(button => button.key === key)) onNotify?.('error', error.message || String(error));
    }); }}
    onOpenVariables={() => setVariablesOpen(true)}
    onOpenRequestPreview={() => setRequestPreviewOpen(true)}
    renderMainActions={onDismiss => renderRoleplaySlot?.('eleckoi.roleplay.conversation.input.menu.actions', { onDismiss })}
    renderMoreActions={onOpen => renderRoleplaySlot?.('eleckoi.roleplay.header.menu', { onOpen })}
    onOpenChatBackground={onOpenChatBackground}
    onEnterDeleteMode={enterDeleteMode}
    canDeleteMessages={displayedMessages.some((message) => message.id !== "opening")}
    onRegenerate={regenerateFrom}
    regenerateTargetMessageId={regenerateTargetMessageId}
  />;
  const roleplayDock = chatDisplay?.generation_stats_enabled === false
    ? renderRoleplaySlot?.("eleckoi.roleplay.conversation.composer.dock", { generationStatsEnabled: false })
    : undefined;
  const residentComposer = renderRoleplaySlot?.(
    "eleckoi.roleplay.conversation.composer.bar",
    {
      variant: "composer",
      placeholder: tUi("输入消息"),
      submitOnEnter,
      leadingAccessory: roleplayMenu,
      dockAccessory: roleplayDock,
      renderBridgeSlot: renderRoleplaySlot,
    },
  ) ?? null;
  const composedInput = renderRoleplaySlotChain && dshComposerOwner
    ? renderRoleplaySlotChain(
      "eleckoi.roleplay.conversation.composer",
      { ...dshComposerOwner, renderBridgeSlot: renderRoleplaySlot },
      { fallback: residentComposer, overlay: true },
    ) ?? residentComposer
    : residentComposer;

  const rowProps = {
    conversationId, layoutMode, profile, avatarShape,
    userAvatar, assistantAvatar,
    openingCharacter: pageView?.chat?.chatBackgroundCharacter?.id === characterId ? pageView?.chat?.chatBackgroundCharacter : undefined,
    userPinImage: persona.user_portrait || persona.user_square || userAvatar,
    assistantPinImage: persona.assistant_cover || persona.assistant_square || assistantAvatar,
    onPinAvatar: setPinnedAvatar, userName: persona.user_name, assistantName: persona.assistant_name,
    onEditCharacter: characterId ? editChatCharacter : undefined,
    showRoleplayTimestamp: chatDisplay?.roleplay_timestamps_enabled !== false,
    showRoleplayFloor: chatDisplay?.roleplay_message_floors_enabled !== false,
    onOpenProcess: openProcess, onEditMessage: onEditMessage ? rowActions.edit : undefined,
    onBranchMessage: onBranchMessage ? rowActions.branch : undefined, branchDisabled: branching || isSending,
    onEditOpening: !isSending && onEditOpening ? rowActions.editOpening : undefined,
    onSelectOpening: isSending ? undefined : selectOpening,
    onRegenerate: regenerateFrom, deleteMode, deleteFromMessageId,
    onSelectDeleteFrom: setDeleteFromMessageId, runtimeSessionId,
    renderRoleplaySlot, renderRoleplayMessage, loadImage, onRegenerateImage: isSending ? undefined : regenerateImage, onOpenFile: openFile,
  };

  const renderChatContent = (characterFrontend, hasSelectedProject) => {
    const customChat = activeView === 'chat' && hasSelectedProject;
    const chatContent = isSwitchingChat || activeView !== 'chat' ? null : (
      <RoleplayTranscript rows={{ messages: displayedMessages, rowProps, floorNumbers, latestAssistantIndex, deleteFromIndex,
        processTarget: processMessage?.runtimeSessionId === runtimeSessionId ? processTarget : null,
        processTurn: processMessage?.dshTurn, closeProcess }}
        viewOwner={dshConversation?.viewOwner} renderSlot={renderRoleplaySlot}
        followTailRequestId={scrollRequest?.source === "regeneration" ? scrollRequest.revision : undefined}>
        {nativeChat => {
          const fallback = characterFrontend ?? nativeChat;
          return renderRoleplaySlotChain?.('eleckoi.roleplay.chat.frontend', { characterId, conversationId, fallback }, { fallback }) ?? fallback;
        }}
      </RoleplayTranscript>
    );
    return <div className="chat-conversation-body native-roleplay-content" data-roleplay-view={activeView}
      data-character-frontend={customChat || undefined} aria-busy={isSwitchingChat || undefined}>
      {renderRoleplaySlot?.('eleckoi.roleplay.background', { wallpaper: chatWallpaper, activeView })}
      {renderConversationContent?.({ header: null, hero: false, phase: 'active', widthPreference, widthControls: customChat ? false : undefined,
        onScrollElement: bindMessageScrollElement,
        views: (
          <div className="chat-transcript-region">
            {activeView === "chat" ? <RichMessageRenderProvider key={conversationId} messages={displayedMessages}
              enabled={chatDisplay?.rich_message_limit_enabled ?? DEFAULT_CHAT_DISPLAY_PREFERENCES.rich_message_limit_enabled}
              floorLimit={chatDisplay?.rich_message_floor_limit ?? RICH_MESSAGE_FLOOR_RANGE.defaultValue}>
              {chatContent}
            </RichMessageRenderProvider> : activeView === "trajectory" ? <Suspense fallback={<div className="trajectory-state">{tUi("正在加载轨迹...")}</div>}>
              <TrajectoryView
                key={`${conversationId}:${trajectoryRevision}`}
                conversationId={conversationId}
                isSending={isSending}
                refreshRevision={trajectoryRevision}
                renderSlot={renderRoleplaySlot}
                viewOwner={dshConversation?.viewOwner}
              />
            </Suspense> : activeView === undefined ? null : dshConversation?.renderView(activeView)}
          </div>
        ),
        composer: customChat ? null : (
          <div className="chat-composer-region" inert={isSwitchingChat || undefined}>
            {deleteMode ? (
              <div className="chat-message-delete-bar" aria-label={tUi("删除消息")}>
                <button className="delete-confirm" type="button" disabled={!deleteFromMessageId || deletingMessages}
                  onClick={() => setDeleteConfirmationOpen(true)}>
                  {deletingMessages ? tUi("删除中") : tUi("删除")}
                </button>
                <button type="button" disabled={deletingMessages} onClick={cancelDeleteMode}>{tUi("取消")}</button>
              </div>
            ) : (
              <>
                <div className="chat-running-seat" data-chat-running-seat="">
                  {liveProcess ? <div className="chat-composer-process">
                    <AgentProcessStatus key={liveReply ? 'process' : 'waiting'} presentation={liveProcess}
                      onClick={liveReply ? () => openProcess(liveReply) : undefined} />
                  </div> : null}
                </div>
                {dshInputDock}
                {composedInput}
              </>
            )}
          </div>
        ),
      })}
    </div>;
  };

  return (
    <section
      ref={chatPanelRef}
      className={`chat-panel layout-${layoutMode} view-${activeView}${profile?.assistant_bubble_enabled ? " assistant-bubble-enabled" : ""}${deleteMode ? " message-delete-mode" : ""}`}
      data-conversation-tabs-hidden={!showViewTabs || undefined}
      data-roleplay-backdrop={layoutMode === 'roleplay' && activeView === 'chat' && roleplayStyle.backdrop_enabled || undefined}
      data-roleplay-bubbles={layoutMode === 'roleplay' && activeView === 'chat' && roleplayStyle.bubbles_enabled || undefined}
      style={displayStyle}
    >
      <ChatHeader currentTitle={currentTitle} headerLeading={headerLeading} renderHeaderActions={dshConversation?.renderHeaderActions}
        renderHeaderUtilities={dshConversation?.renderHeaderUtilities}
        onCreateChat={onCreateChat} renderRoleplaySlot={renderRoleplaySlot} showViewTabs={showViewTabs} viewTabs={viewTabs}
        activeView={activeView} selectView={selectView} renderEntryActions={dshConversation?.renderEntryActions} />

      <CharacterFrontendView characterId={characterId} conversationId={conversationId}>{renderChatContent}</CharacterFrontendView>
      {activeView === "chat" && pinnedAvatar ? <PinnedAvatar src={pinnedAvatar.src} name={pinnedAvatar.name} containerRef={chatPanelRef} onClose={() => setPinnedAvatar(null)} /> : null}
      {processMessage ? (
        <AgentProcessDialog
          key={processSelection.id}
          message={messages.find((item) => (
            item.id === processMessage.id
            || item.renderKey === (processMessage.renderKey || processMessage.id)
          )) || processMessage}
          onContentTarget={setProcessTarget}
          onClose={dismissProcess}
        />
      ) : null}
      {variablesOpen ? <VariableViewerDialog key={conversationId} isSending={isSending} conversationId={conversationId} conversationModel={conversationModel} onClose={() => setVariablesOpen(false)} onNotify={onNotify} /> : null}
      {nativeAuthorUi.panel?.conversationId === conversationId ? <NativeScriptPanel key={nativeAuthorUi.panel.key}
        runtime={nativeAuthorRuntime} panel={nativeAuthorUi.panel} /> : null}
      {requestPreviewOpen ? <RequestPreviewDialog key={conversationId} conversationId={conversationId} conversationModel={conversationModel} onClose={() => setRequestPreviewOpen(false)} /> : null}
      {toolsOpen ? <AgentToolsDialog
        presetCatalog={presetCatalog}
        onClose={() => setToolsOpen(false)}
        onManage={onOpenPresetTools}
        onNotify={onNotify}
      /> : null}
      <ConfirmationDialog
        open={deleteConfirmationOpen}
        title={tUi("删除这些消息？")}
        description={tUi("将删除选中消息及其后的全部内容，共 {value0} 条。相关变量、设定状态、工具调用和媒体记录也会一起回退或清理。", {value0: selectedDeleteCount})}
        confirmLabel={tUi("删除消息")}
        destructive
        busy={deletingMessages}
        onCancel={() => setDeleteConfirmationOpen(false)}
        onConfirm={confirmDeleteMessages}
      />
    </section>
  );
}

/** DSH keeps its keyed Chat seats; only the product presentation is selected here. */
function RoleplayTranscript({ rows, viewOwner, renderSlot, followTailRequestId, children }) {
  const [source] = useState(() => createSnapshotStore(rows));
  // Match the committed product data to the native seats before the browser paints.
  useLayoutEffect(() => {
    const previous = source.getSnapshot();
    const rowProps = shallowEqual(previous.rowProps, rows.rowProps) ? previous.rowProps : rows.rowProps;
    const next = { ...rows, rowProps };
    if (!shallowEqual(previous, next)) source.set(next);
  }, [source, rows]);
  const { inspectCall, viewRequest, openView, completeViewRequest } = viewOwner ?? {};
  const opening = useMemo(() => <RoleplayOpening />, []);
  const chat = useMemo(() => renderSlot?.("eleckoi.roleplay.chat", {
    inspectCall, viewRequest, openView, completeViewRequest,
    before: opening, runningStatusTarget: null, followTailRequestId,
    renderChatNode: renderRoleplayNode, renderPendingInput: renderRoleplayPendingInput,
  }), [renderSlot, inspectCall, viewRequest, openView, completeViewRequest, opening, followTailRequestId]);
  return <RoleplayRowsContext.Provider value={source}>{children(chat ?? opening)}</RoleplayRowsContext.Provider>;
}

function useRoleplayRow(select) {
  const source = useContext(RoleplayRowsContext);
  const read = useMemo(() => {
    let snapshot, selection;
    return () => {
      const next = source.getSnapshot();
      if (next === snapshot) return selection;
      const selected = select(next);
      if (!shallowEqual(selection, selected)) selection = selected;
      snapshot = next;
      return selection;
    };
  }, [source, select]);
  return useSyncExternalStore(source.subscribe, read, read);
}

function renderRoleplayNode(owner, renderOfficial, index) {
  return <RoleplayNode owner={owner} renderOfficial={renderOfficial} index={index} />;
}

function renderRoleplayPendingInput({ input }) {
  return <RoleplayPendingInput input={input} />;
}

function RoleplayNode({ owner, renderOfficial, index }) {
  const select = useCallback(snapshot => {
    const { messages, rowProps, processTarget, processTurn } = snapshot;
    const seat = selectRoleplayChatSeat(messages, rowProps.runtimeSessionId, owner.node);
    const turn = officialProcessTurn(owner);
    const target = processTurn === turn ? processTarget : null;
    const answer = target || seat === undefined ? roleplayAnswerForTurn(messages, rowProps.runtimeSessionId, turn) : undefined;
    const part = target || seat === undefined ? officialProcessPart(owner, answer) : null;
    const waiting = seat?.item.role === 'assistant' && seat.item.pending
      && !String(seat.item.displayContent ?? seat.item.content ?? '').trim() && !seat.item.roleplayBlocks?.length;
    return { ...selectRoleplayRow(snapshot, waiting ? null : seat),
      fallback: seat === undefined && !part, target: part ? target : null, part, closeProcess: snapshot.closeProcess };
  }, [owner]);
  const row = useRoleplayRow(select);
  if (row.fallback) return renderOfficial?.() ?? null;
  return <>
    {row.item ? <MessageList {...row.rowProps} seat={row} officialNode /> : null}
    {row.target && renderOfficial ? <OfficialProcessNode target={row.target} owner={owner} renderOfficial={renderOfficial}
      part={row.part} index={index} onInspect={row.closeProcess} /> : null}
  </>;
}

function RoleplayPendingInput({ input }) {
  const select = useCallback(snapshot => {
    const { messages, rowProps } = snapshot;
    const seat = selectRoleplayPendingInput(messages, rowProps.runtimeSessionId, input);
    if (seat.item.conversationId !== rowProps.conversationId) seat.item = { ...seat.item, conversationId: rowProps.conversationId };
    return selectRoleplayRow(snapshot, seat);
  }, [input]);
  const row = useRoleplayRow(select);
  return <MessageList {...row.rowProps} seat={row} />;
}

function selectOpeningRow(snapshot) {
  const index = snapshot.messages.findIndex(item => item.id === 'opening');
  return selectRoleplayRow(snapshot, index >= 0 ? { item: snapshot.messages[index], index } : null);
}

function RoleplayOpening() {
  const row = useRoleplayRow(selectOpeningRow);
  return row.item ? <MessageList {...row.rowProps} seat={row} /> : null;
}

const ownedRoleplayItems = new WeakMap();

function selectRoleplayRow(snapshot, seat) {
  if (!seat) return { item: null };
  const { messages, rowProps } = snapshot;
  const { index } = seat;
  let { item } = seat;
  if (!item.conversationId) {
    let owned = ownedRoleplayItems.get(item);
    if (!owned || owned.conversationId !== rowProps.conversationId) {
      owned = { ...item, conversationId: rowProps.conversationId };
      ownedRoleplayItems.set(item, owned);
    }
    item = owned;
  }
  return { rowProps, item, index, ...roleplayRowDisplay(snapshot, rowProps, item, index, messages) };
}

function roleplayRowDisplay({ latestAssistantIndex, deleteFromIndex, floorNumbers }, { layoutMode, profile }, item, index, messages) {
  const nextRole = messages[index + 1]?.role;
  return {
    spacingAfter: nextRole ? layoutMode === 'agent' && item.role === 'user' && nextRole === 'assistant'
      ? profile.reply_spacing : profile.turn_spacing : 0,
    selectedForDelete: deleteFromIndex >= 0 && index >= deleteFromIndex,
    isLatestAssistant: index === latestAssistantIndex,
    floorNumber: layoutMode === 'agent' ? undefined
      : floorNumbers?.numbers[index] ?? floorNumbers?.next ?? messageFloorNumber(messages, index),
  };
}

export function MessageList({
  conversationId,
  entering,
  messages = emptyMessages,
  seat,
  officialNode = false,
  openingOnly = false,
  layoutMode,
  profile,
  avatarShape,
  userAvatar,
  assistantAvatar,
  openingCharacter,
  userPinImage,
  assistantPinImage,
  onPinAvatar,
  onEditCharacter,
  userName,
  assistantName,
  showRoleplayTimestamp,
  showRoleplayFloor,
  floorNumbers,
  latestAssistantIndex: knownLatestAssistantIndex,
  deleteFromIndex: knownDeleteFromIndex,
  onOpenProcess,
  onEditMessage,
  onBranchMessage,
  branchDisabled,
  onEditOpening,
  onSelectOpening,
  onRegenerate,
  deleteMode,
  deleteFromMessageId,
  onSelectDeleteFrom,
  runtimeSessionId,
  renderRoleplaySlot,
  renderRoleplayMessage,
  loadImage,
  onRegenerateImage,
  onOpenFile,
}) {
  const [isEntering, setIsEntering] = useState(Boolean(entering));
  const latestAssistantIndex = knownLatestAssistantIndex ?? messages.findLastIndex((message) => message.role === "assistant" && !message.pending);
  const regenerateMessage = useCallback((message) => onRegenerate?.({
    targetMessageId: message.id,
  }), [onRegenerate]);
  const deleteFromIndex = deleteMode
    ? knownDeleteFromIndex ?? messages.findIndex((message) => message.id === deleteFromMessageId)
    : -1;
  const openingIndex = openingOnly ? messages.findIndex(message => message.id === 'opening') : -1;
  const rows = seat ? [seat] : openingOnly
    ? (openingIndex < 0 ? [] : [{ item: messages[openingIndex], index: openingIndex }])
    : messages.map((item, index) => ({ item, index }));

  useEffect(() => {
    if (!entering) {
      setIsEntering(false);
      return undefined;
    }
    setIsEntering(true);
    const timer = window.setTimeout(() => setIsEntering(false), 220);
    return () => window.clearTimeout(timer);
  }, [conversationId, entering]);

  return (
    <div
      className={`message-flow${isEntering ? " is-conversation-entering" : ""}`}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setIsEntering(false);
      }}
    >
      {rows.map((row) => {
        const { item, index } = row;
        const rowKey = item.renderKey || item.id || `${item.role || "message"}-${item.created_at || index}`;
        const { spacingAfter, selectedForDelete, isLatestAssistant, floorNumber } = row.rowProps ? row
          : roleplayRowDisplay({ latestAssistantIndex, deleteFromIndex, floorNumbers }, { layoutMode, profile }, item, index, messages);
        return <MessageRow
          key={rowKey}
          item={item}
          anchorKey={officialNode ? undefined : String(rowKey)}
          index={index}
          spacingAfter={spacingAfter}
          selectedForDelete={selectedForDelete}
          deleteMode={deleteMode}
          layoutMode={layoutMode}
          avatarShape={avatarShape}
          userAvatar={userAvatar}
          assistantAvatar={assistantAvatar}
          openingCharacter={item.id === 'opening' || item.roleplayBlocks?.length ? openingCharacter : undefined}
          userPinImage={userPinImage}
          assistantPinImage={assistantPinImage}
          userName={userName}
          assistantName={assistantName}
          isLatestAssistant={isLatestAssistant}
          floorNumber={floorNumber}
          showRoleplayTimestamp={showRoleplayTimestamp}
          showRoleplayFloor={showRoleplayFloor}
          onOpenProcess={onOpenProcess}
          onPinAvatar={onPinAvatar}
          onEditCharacter={onEditCharacter}
          onEditMessage={onEditMessage}
          onBranchMessage={onBranchMessage}
          branchDisabled={branchDisabled}
          onEditOpening={onEditOpening}
          onSelectOpening={onSelectOpening}
          onRegenerate={regenerateMessage}
          onSelectDeleteFrom={onSelectDeleteFrom}
          runtimeSessionId={runtimeSessionId}
          renderRoleplaySlot={renderRoleplaySlot}
          renderRoleplayMessage={renderRoleplayMessage}
          loadImage={loadImage}
          onRegenerateImage={onRegenerateImage}
          onOpenFile={onOpenFile}
        />;
      })}
    </div>
  );
}

const MessageRow = memo(function MessageRow({
  item,
  anchorKey,
  index,
  spacingAfter,
  selectedForDelete,
  deleteMode,
  layoutMode,
  avatarShape,
  userAvatar,
  assistantAvatar,
  openingCharacter,
  userPinImage,
  assistantPinImage,
  userName,
  assistantName,
  isLatestAssistant,
  floorNumber,
  showRoleplayTimestamp,
  showRoleplayFloor,
  onOpenProcess,
  onPinAvatar,
  onEditCharacter,
  onEditMessage,
  onBranchMessage,
  branchDisabled,
  onEditOpening,
  onSelectOpening,
  onRegenerate,
  onSelectDeleteFrom,
  runtimeSessionId,
  renderRoleplaySlot,
  renderRoleplayMessage,
  loadImage,
  onRegenerateImage,
  onOpenFile,
}) {
  const tUi = useProductTranslation();
  const pluginScopeActive = !deleteMode && item.runtimeSessionId === runtimeSessionId;
  const pluginMessage = pluginScopeActive && renderRoleplaySlot && !item.pending;
  const pluginActions = pluginMessage && item.role === "assistant" && item.dshMessageId
    ? renderRoleplaySlot("eleckoi.roleplay.message.actions", {
      conversationId: item.conversationId, productMessageId: item.id, messageId: item.dshMessageId,
    }) : null;
  const pluginAfter = pluginMessage
    ? renderRoleplaySlot("eleckoi.roleplay.message.after", {
      conversationId: item.conversationId, productMessageId: item.id,
      messageId: item.dshMessageId || null, role: item.role,
    }) : null;
  const renderMessageContent = pluginScopeActive ? renderRoleplayMessage : undefined;
  const renderMessageEditor = useCallback((message, editor, fallback) => renderRoleplaySlot?.('eleckoi.roleplay.message.editor', {
    ...editor,
    conversationId: message.conversationId,
    productMessageId: message.id,
    messageId: message.dshMessageId ?? null,
    role: message.role,
  }, { fallback }), [renderRoleplaySlot]);
  // Rewind/edit/delete target the durable Session event. Historical rows can
  // legitimately have no projected turn until a closing tail is rebound.
  const canMutate = item.id === "opening" ? item.canChangeOpening === true : Number.isSafeInteger(item.sessionEventSeq);
  const bubble = <MessageBubble
    message={item}
    openingCharacter={openingCharacter}
    avatar={item.role === "user" ? userAvatar : assistantAvatar}
    pinSrc={item.role === "user" ? userPinImage : assistantPinImage}
    name={item.role === "user" ? userName : assistantName}
    layoutMode={layoutMode}
    avatarShape={avatarShape}
    isLatestAssistant={isLatestAssistant}
    floorNumber={floorNumber}
    showRoleplayTimestamp={showRoleplayTimestamp}
    showRoleplayFloor={showRoleplayFloor}
    onOpenProcess={onOpenProcess}
    onPinAvatar={onPinAvatar}
    onEditCharacter={deleteMode ? undefined : onEditCharacter}
    onEdit={deleteMode || !canMutate ? undefined : item.id === "opening" ? onEditOpening : onEditMessage}
    onBranch={deleteMode || !Number.isSafeInteger(item.branchEventSeq) ? undefined : onBranchMessage}
    branchDisabled={branchDisabled}
    onSelectOpening={deleteMode || !canMutate ? undefined : onSelectOpening}
    onRegenerate={deleteMode || !canMutate ? undefined : onRegenerate}
    pluginActions={pluginActions}
    pluginAfter={pluginAfter}
    renderMessageContent={renderMessageContent}
    renderMessageEditor={pluginMessage ? renderMessageEditor : undefined}
    loadImage={loadImage}
    onRegenerateImage={deleteMode ? undefined : onRegenerateImage}
    onOpenFile={onOpenFile}
  />;

  return (
    <div
      className="message-flow-row"
      data-index={index}
      data-chat-anchor-key={anchorKey}
      data-chat-paging-anchor={anchorKey ? "true" : undefined}
      style={{ paddingBottom: `${spacingAfter}px` }}
    >
      {deleteMode ? (
        <div className={`message-delete-selection-row layout-${layoutMode}${selectedForDelete ? " is-selected" : ""}`}>
          <input
            className="message-delete-checkbox"
            type="checkbox"
            checked={selectedForDelete}
            disabled={item.id === "opening" || !canMutate}
            aria-label={tUi("从这条消息开始删除{value0}", {value0: selectedForDelete ? tUi("，已选中") : ""})}
            onChange={() => onSelectDeleteFrom(item.id)}
          />
          {bubble}
        </div>
      ) : bubble}
    </div>
  );
});
