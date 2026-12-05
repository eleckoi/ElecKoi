import { EditorView } from '@codemirror/view';
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives';
import { installBrowserIconSprite } from '../helpers/browserIconSprite.js';
import '../../src/app/windows/styles/dsh-theme-bridge.css';
import { createCharacterOpenings, characterOpeningsSchema } from '../../../../packages/shared/src/contracts/characterOpenings/schemas';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CharacterEditorWindow } from '../../src/app/windows/CharacterEditorWindow.jsx';
import { OfficialMarkdownProvider } from '../../src/ui/messages/OfficialMarkdown.jsx';
import { CharacterDetailPanel } from '../../src/modules/persona/components/CharacterDetailPanel.jsx';
import { PresetOverview } from '../../src/modules/presets/components/PresetOverview.jsx';
import { PresetProvider } from '../../src/modules/presets/components/PresetContext.jsx';
import { createEntryDraft } from '../../src/modules/settingLibraries/model/settingLibraryEditing.js';
import '../../src/app/windows/styles/tokens.css';
import '../../src/app/windows/styles/base.css';
import '../../src/app/windows/shell/styles/titlebar.css';
import '../../src/app/windows/shell/styles/client-shell.css';
import '../../src/app/windows/shell/styles/desktop-page-transition.css';
import '../../src/modules/persona/styles/character-editor.css';
import '../../src/modules/persona/styles/character-home.css';
import '../../src/modules/settingLibraries/styles/setting-library.css';
import '../../src/ui/styles/editor-sidebar.css';
import '../../src/mobile/mobile.css';
import '../../src/mobile/mobile-character-editor.css';

installBrowserIconSprite();
const character = { id: 'synthetic-character', name: '合成角色', persona: {},
  cast: [{ id: 'synthetic-speaker', name: '合成发言角色' }] };
const characterCatalog = {
  refresh: async () => ({ items: [character] }),
  update: async ({ cast }) => {
    character.cast = structuredClone(cast);
    return { items: [character] };
  },
};
const opening = { ...createEntryDraft('', 0, []), id: 'fixed-opening-assistant', kind: 'opening', title: '开场白', enabled: true,
  defaultOpeningMessageId: 'synthetic-opening', openingMessages: [{ id: 'synthetic-opening', title: '合成主开场白', content: '合成开场正文。'.repeat(200) }] };
const version = { id: 'synthetic-version', name: '合成版本', entries: [{ ...createEntryDraft('', 1, []), id: 'synthetic-setting', title: '合成设定' }], groups: [], promptPositions: [], expandedGroupIds: [], listAllExpanded: false };
let stored = { ...version, characterId: character.id, activeVersionId: version.id, versions: [version] };
const settings = { getSnapshot: () => ({ status: 'ready', value: stored }), subscribe: () => () => {}, read: async () => stored,
  save: async (_id, draft) => { stored = structuredClone(draft); return stored; } };
let openingStored = characterOpeningsSchema.parse({ ...createCharacterOpenings(character.id), openingMessages: opening.openingMessages, defaultOpeningMessageId: opening.defaultOpeningMessageId });
const openings = { getSnapshot: () => ({ status: 'ready', value: openingStored }), subscribe: () => () => {}, read: async () => openingStored,
  save: async (_id, draft) => { if (window.syntheticSaveFails) throw Error('合成保存失败'); openingStored = characterOpeningsSchema.parse(draft); window.syntheticSaveCount++; return openingStored; } };
const variables = { getSnapshot: () => ({ status: 'ready', value: { versions: [{ id: 'synthetic-variables', name: '合成变量版本' }] } }),
  subscribe: () => () => {}, read: async () => {} };
window.syntheticSaveCount = 0;
window.syntheticSaveFails = false;
const openingQuery = new URLSearchParams(location.search);
const compact = openingQuery.has('compact');
window.editorViewFor = label => EditorView.findFromDOM(document.querySelector(`[role="textbox"][aria-label="${label}"]`));
window.editorViewAt = node => EditorView.findFromDOM(node);
window.openingSaved = () => openingStored;
window.castSaved = () => character.cast;
if (openingQuery.has('long')) openingStored.openingMessages[0].content = openingQuery.get('long') === 'single' ? '长文夹带代码 const x = 1; <div>内容</div>'.repeat(60000) : Array.from({ length: 100000 }, (_, i) => `${i} 创作内容 const x = 1; <div>内容</div>\n`).join('');

const preset = { id: 'synthetic-preset', name: '合成预设', purpose: 'roleplay', modelTags: [],
  profile: { authorName: '合成作者', usageInstructions: '合成使用说明', timeline: [] } };
const catalogSnapshot = { status: 'ready', error: '', catalog: { groups: [], presets: [preset], activePresetIds: { roleplay: preset.id } } };
const catalogModel = { subscribe: () => () => {}, getSnapshot: () => catalogSnapshot };
function CatalogFixture() {
  const [detail, setDetail] = useState(null);
  const close = () => setDetail(null);
  return <OfficialMarkdownProvider component={MarkdownText}>
    <button type="button" data-catalog-trigger="character" onClick={event => setDetail({ type: 'character', trigger: event.currentTarget })}>打开角色</button>
    <button type="button" data-catalog-trigger="preset" onClick={event => setDetail({ type: 'preset', trigger: event.currentTarget })}>打开预设</button>
    {detail?.type === 'character' && <CharacterDetailPanel character={character} trigger={detail.trigger} onClose={close} />}
    {detail?.type === 'preset' && <PresetProvider catalogModel={catalogModel}><PresetOverview trigger={detail.trigger} onBack={close} /></PresetProvider>}
  </OfficialMarkdownProvider>;
}

createRoot(document.getElementById('root')).render(openingQuery.has('catalog') ? <CatalogFixture /> : <div className={compact ? 'mobile-shell' : ''} style={{ height: '100vh' }}><div className={compact ? 'mobile-character-editor' : ''} style={{ height: '100vh' }}>
  <OfficialMarkdownProvider component={MarkdownText}><CharacterEditorWindow compact={compact} embeddedCharacterId={character.id} characterCatalog={characterCatalog}
    characterConfiguration={{ settingLibraries: settings, openings, variables }}
    renderHeader={({ dirty, saving, save }) => <header style={{ height: 40, gridColumn: '1 / -1', padding: 10, display: 'flex', justifyContent: 'space-between' }}>
      合成角色编辑器
      {compact && <button className="setting-library-save-button" disabled={!dirty || saving} onClick={save}>{saving ? '保存中…' : '保存'}</button>}
    </header>} /></OfficialMarkdownProvider>
</div></div>);
