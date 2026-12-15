import { useProductTranslation } from "../app/i18n/ProductLocaleContext.jsx";
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { shallowEqual } from '@deepseek-ai/dsh-client-store';
import { useMainPageView } from '../app/windows/MainPageContext.jsx';
import { RoleplayInputMenu } from '../modules/chat/components/RoleplayInputMenu.jsx';
import { AgentToolsDialog } from '../modules/chat/components/AgentToolsDialog.jsx';
import { MobileConversationPage } from './MobileConversationPage.jsx';
import { DshEntryActionsMenu } from '../ui/ui/DshEntryActionsMenu.jsx';
import { CreatorStudioDeleteMessagesDialog, CreatorStudioHero } from '../modules/creatorStudio/index.js';

/** Official Chat keeps its native tool cards; the resident mobile composer owns input and stats. */
export function MobileCreatorStudioConversation({ model, headerTarget, cornerTarget, editing = false, onCreate, onSelectCharacter, onError,
  sessionId, useSession, useInput, useWorkspaces, useSessionStatus, useInspectCall, useConversationViews, useEntryPins, useEntryActions, setPinned, useStore, actions, openView, selectView, renderHeaderSlot, renderSlot, renderSlotChain, renderFactorySlot }) {
  const tUi = useProductTranslation();
  const view = useMainPageView();
  const session = useSession(snapshot => snapshot, shallowEqual);
  const input = useInput(snapshot => snapshot);
  const hero = session.blank && !editing;
  const pendingInteraction = useSessionStatus(snapshot => snapshot.get(sessionId)?.pendingInteraction);
  const inspectCall = useInspectCall(value => value);
  const activeView = useStore(value => value.view);
  const tabs = useConversationViews(value => value);
  const unpinned = useEntryPins(value => value), hasEntryActions = useEntryActions(value => value);
  const active = tabs.find(tab => tab.id === activeView) ?? tabs.find(tab => tab.id === 'chat') ?? tabs[0];
  const viewRequest = useStore(value => value.viewRequest ?? null);
  const viewOwner = { inspectCall, viewRequest, openView, completeViewRequest: actions.completeViewRequest };
  const [tools, setTools] = useState(false);
  const [deleteRequest, setDeleteRequest] = useState(null);
  if (deleteRequest && deleteRequest.sessionId !== sessionId) setDeleteRequest(null);
  const notify = useCallback((kind, text) => { if (kind === 'error') onError(text); }, [onError]);
  useEffect(() => { if (!session.running) void model.refresh().catch(error => onError(error)); }, [model, session.running, onError]);
  async function regenerate() {
    try { await model.regenerate(); } catch (error) { onError(error); }
  }
  const menu = <RoleplayInputMenu key={sessionId} purpose="creator" presetCatalog={view.presets} isSending={session.running}
    onSelectCharacter={onSelectCharacter} onCreateChat={onCreate} onOpenTools={() => setTools(true)}
    onOpenWorkspaceFiles={globalThis.__ELECKOI_CLIENT_PLATFORM__?.kind === 'android' && view.pushRoute
      ? () => view.pushRoute({ kind: 'creator-workspace-files', sessionId }) : undefined}
    onEnterDeleteMode={() => setDeleteRequest({ sessionId })} canDeleteMessages={!session.blank}
    onRegenerate={regenerate} regenerateTargetMessageId={session.blank ? null : sessionId} />;
  const resident = renderSlot('eleckoi.creator-studio.composer.bar', {
    variant: hero ? 'hero' : 'composer', placeholder: hero ? tUi("发消息或创建任务，/ 调用指令，@ 文件或对话") : tUi("输入消息"), submitOnEnter: false, leadingAccessory: menu,
  });
  const composer = renderSlotChain('eleckoi.creator-studio.composer', {
    sessionId, session, pendingInteraction,
  }, { fallback: resident, overlay: true });
  return <MobileConversationPage>
    {headerTarget && !hero && createPortal(renderHeaderSlot('eleckoi.creator-studio.session.header.actions', {}), headerTarget)}
    {cornerTarget && createPortal(<>
      {!hero && renderHeaderSlot('eleckoi.creator-studio.session.header.utilities', {})}
      {renderHeaderSlot('eleckoi.creator-studio.session.header.corner', {})}
    </>, cornerTarget)}
    <div className="creator-studio-session-body" data-phase={hero ? 'hero' : 'active'}>
      {!hero && <div className="creator-studio-view-header">
      <div className="chat-header-tabs creator-studio-view-tabs" role="tablist" aria-label={tUi("工作室视图")} data-conversation-tabs="">
        {tabs.filter(tab => !unpinned.includes(tab.id)).map(({ id, label }) => <button type="button" role="tab" key={id}
          aria-selected={active?.id === id} onClick={() => selectView(id)}>{label}</button>)}
      </div>
      {hasEntryActions ? <DshEntryActionsMenu region="conversation" renderActions={onDismiss => renderHeaderSlot('eleckoi.creator-studio.session.header.views.actions', {
        entries: tabs.filter(tab => unpinned.includes(tab.id)).map(tab => ({ id: tab.id, label: tab.label, pinned: false, active: tab.id === active?.id })),
        onOpen: selectView, onPinnedChange: setPinned, onDismiss,
      })} /> : null}
      </div>}
      <div className="creator-native-content">
        {renderFactorySlot('eleckoi.conversation.frame', { presentation: { header: null, variant: 'embedded', widthControls: false, hero, phase: hero ? 'hero' : 'active',
          views: !hero && <div className={`creator-studio-transcript${active?.id !== 'chat' ? ' creator-studio-panel-view' : ''}${active?.id === 'trajectory' ? ' creator-studio-trajectory trajectory-host' : ''}`}>
            {active && renderSlot('eleckoi.creator-studio.view', viewOwner, { only: active.id })}
          </div>,
          composer: <div className="chat-composer-region" inert={editing ? true : undefined} aria-busy={editing || undefined}>
            {hero && <CreatorStudioHero model={model} sessionId={sessionId} presetCatalog={view.presets} useWorkspaces={useWorkspaces} renderSlot={renderSlot} onError={onError} />}
            {renderSlot('eleckoi.creator-studio.input.dock', { session, input })}{composer}
          </div>,
        } })}
      </div>
    </div>
    {tools && <AgentToolsDialog purpose="creator" presetCatalog={view.presets} onNotify={notify}
      onClose={() => setTools(false)} onManage={view.openPresetTools} />}
    {deleteRequest?.sessionId === sessionId && <CreatorStudioDeleteMessagesDialog model={model} sessionId={sessionId}
      busy={session.running || editing} onClose={() => setDeleteRequest(current => current === deleteRequest ? null : current)} />}
  </MobileConversationPage>;
}
