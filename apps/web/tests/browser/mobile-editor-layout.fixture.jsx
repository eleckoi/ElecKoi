import '../../src/modules/scripts/styles/script-libraries.css';
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { installBrowserIconSprite } from '../helpers/browserIconSprite.js';
import { ScriptLibrariesPanel } from '../../src/modules/scripts/components/ScriptLibrariesPanel.jsx';
import { RegexRulesPanel } from '../../src/modules/regex/components/RegexRulesPanel.jsx';
import { SettingLibraryPanel } from '../../src/modules/settingLibraries/components/SettingLibraryPanel.jsx';
import { SettingLibraryManager } from '../../src/modules/settingLibraries/components/SettingLibraryManager.jsx';
import { VariableConfigPanel } from '../../src/modules/variables/components/VariableConfigPanel.jsx';
import { PresetPromptEditor } from '../../src/modules/presets/components/PresetPromptEditor.jsx';
import { PresetToolsEditor } from '../../src/modules/presets/components/PresetToolsEditor.jsx';
import { DynamicSettingsPanel } from '../../src/modules/settingLibraries/components/DynamicSettingsPanel.jsx';
import { AssetLibraryToolbar } from '../../src/modules/characterAssets/AssetLibraryToolbar.jsx';
import { CharacterAssetLibrary } from '../../src/modules/characterAssets/CharacterAssetLibrary.jsx';
import { NativeFrontendProvider } from '../../src/modules/authorFrontend/hooks/NativeFrontendContext.jsx';
import '../../src/modules/characterAssets/character-assets.css';
import { createEntryDraft, createGroupDraft } from '../../src/modules/settingLibraries/model/settingLibraryEditing.js';
import { createObjectDraft, createVariableDraft } from '../../src/modules/variables/model/variableConfigEditing.js';
import { EditorPresentationContext } from '../../src/ui/ui/EditorPresentationContext.jsx';
import { Input, Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives';
import { editorCollectionService } from '../helpers/editorCollectionServices.js';
import '../../src/app/windows/styles/tokens.css';
import '../../src/app/windows/styles/base.css';
import '../../src/ui/styles/editor-sidebar.css';
import '../../src/modules/regex/styles/regex-rules.css';
import '../../src/modules/settingLibraries/styles/setting-library.css';
import '../../src/modules/variables/styles/variable-config.css';
import '../../src/modules/presets/styles/preset-panel.css';
import '../../src/modules/settingLibraries/styles/dynamic-settings.css';
import '../../src/mobile/mobile.css';
import '../../src/mobile/mobile-character-editor.css';
import '../../src/mobile/mobile-preset-editor.css';

const kinds = ['settings', 'variables', 'regex', 'scripts', 'merge', 'prompts', 'tools', 'branches', 'assets', 'asset-items'];
const checkDirectoryAlignment = new URLSearchParams(location.search).has('directory-alignment');
const assetService = {
  watchAssets: (characterId, publish) => {
    const createdAt = '2026-11-20T00:00:00.000Z';
    publish({
      characterId, revision: 0,
      folders: [{ id: 'fixture-folder', name: '示例文件夹', parentId: null, createdAt }],
      items: [{ id: 'fixture-image', name: '示例图片.png', type: 'image', mimeType: 'image/png', size: 100, createdAt }],
    });
    return () => {};
  },
  assets: { canReveal: async () => ({ ok: true, value: false }) },
};
const assetConnection = { getSnapshot: () => assetService, subscribe: () => () => {} };
function AssetToolbarFixture() {
  const [menu,setMenu]=useState(null), [formats,setFormats]=useState([]), [sort,setSort]=useState('newest'), [size,setSize]=useState('medium');
  return <div className="character-asset-library"><AssetLibraryToolbar {...{menu,setMenu,formats,setFormats,sort,setSort,size,setSize}}
    newFolder={() => { window.assetToolbarAction='newFolder'; }} upload={() => { window.assetToolbarAction='upload'; }} /></div>;
}
function PresetFixture({ kind }) {
  const [preset, setPreset] = useState(() => ({ id: 'synthetic-preset', name: '合成预设', groups: [], expandedGroupIds: [], promptPositions: [],
    entries: [{ ...createEntryDraft('', 1, []), id: 'synthetic-prompt', title: '合成提示词' }],
    toolGroups: [{ id: 'builtin:variables', name: '合成工具', description: '', source: 'built_in', included: true, enabled: true, members: [] }] }));
  return kind === 'prompts' ? <PresetPromptEditor preset={preset} onChange={setPreset} /> : <PresetToolsEditor preset={preset} onChange={setPreset} />;
}
function treeService(kind) {
  if (kind === 'branches') return { subscribe: () => () => {}, readConversations: async () => [] };
  if (kind === 'merge') {
    const entries = [0, 1].map(index => ({ id: `synthetic-entry-${index}`, title: `合成设定${index}`, kind: 'normal', groupId: 'synthetic-group', treeViewOrder: index + 1 }));
    const current = { id: 'synthetic-current', name: '当前版本', entries: [], groups: [], promptPositions: [], expandedGroupIds: [] };
    const source = { ...current, id: 'synthetic-source', name: '来源版本', entries, groups: [{ id: 'synthetic-group', name: '合成文件夹', parentId: '', treeViewOrder: 0 }] };
    const value = { ...current, characterId: 'synthetic-character', activeVersionId: current.id, versions: [current, source] };
    return { value, listCharacters: async () => ({ items: [] }) };
  }
  const version = kind === 'settings' ? { id: 'synthetic-version', name: '合成版本', entries: [], groups: [], promptPositions: [], expandedGroupIds: [], listAllExpanded: true }
    : { id: 'synthetic-version', name: '合成版本', variables: [], objects: [], initialStateJson: '{}', schemaCode: '', expandedObjectIds: [] };
  if (checkDirectoryAlignment && kind === 'settings') {
    version.groups.push({ ...createGroupDraft('', 1, new Set()), id: 'fixture-parent', name: '示例文件夹' });
    version.entries.push({ ...createEntryDraft('', 2, []), id: 'fixture-root-entry', title: '示例根设定' });
    version.entries.push({ ...createEntryDraft('fixture-parent', 1, []), id: 'fixture-child', title: '示例设定' });
    version.listAllExpanded = false;
  }
  if (checkDirectoryAlignment && kind === 'variables') {
    version.objects.push({ ...createObjectDraft(version), id: 'fixture-parent', name: '示例变量组' });
    version.variables.push({ ...createVariableDraft(version, 'fixture-parent'), id: 'fixture-child', title: '示例变量' });
  }
  if (new URLSearchParams(location.search).has('nested-tree') && ['settings', 'variables'].includes(kind)) {
    const settings = kind === 'settings';
    const addRow = (parent, title) => {
      if (settings) version.entries.push({ ...createEntryDraft(parent, 1, version.entries), title, enabled: true, agentReadStrategy: 'keyword' });
      else version.variables.push({ ...createVariableDraft(version, parent), title, readMode: 'required' });
    };
    let parent = '';
    for (let level = 1; level <= 8; level++) {
      const group = settings ? createGroupDraft(parent, 2, new Set()) : createObjectDraft(version, parent);
      (settings ? version.groups : version.objects).push(group);
      parent = group.id;
      if (level === 1) {
        addRow(parent, '人物关系网');
        addRow(parent, '长名称'.repeat(18));
        if (settings) {
          addRow(parent, '脚本设定');
          version.entries.at(-1).contentMode = 'ejs';
        }
      }
    }
    addRow(parent, '末级内容');
    version.listAllExpanded = false;
  }
  const value = { ...version, characterId: 'synthetic-character', activeVersionId: version.id, versions: [version] };
  return { getSnapshot: () => ({ status: 'ready', value }), subscribe: () => () => {}, read: async () => value, saveViewState: async () => {} };
}
function Fixture() {
  const [subpage, setSubpage] = useState(null);
  const [address, setAddress] = useState({ kind: 'regex', scope: 'character', compact: true });
  const { kind, scope, compact } = address;
  const service = useMemo(() => ['settings', 'variables', 'merge', 'branches'].includes(kind) ? treeService(kind)
    : ['prompts', 'tools'].includes(kind) ? null : editorCollectionService(kind, scope), [kind, scope]);
  const characterStudio = checkDirectoryAlignment && !compact && (kind === 'settings' || kind === 'variables');
  const presentation = useMemo(() => ({ compact, characterStudio, registerSubpage: page => {
    setSubpage(page);
    return () => setSubpage(current => current === page ? null : current);
  } }), [compact, characterStudio]);
  const ownerProps = { [scope === 'preset' ? 'presetId' : 'characterId']: `synthetic-${scope}` };
  return <>
    <div className="setting-library-save-control" data-official-controls style={{ position: 'fixed', top: -2000 }}><Input /><Button variant="outline">操作</Button><Button variant="primary">操作</Button><Switch checked onChange={() => {}} label="官方开启参考" /><Switch checked={false} onChange={() => {}} label="官方关闭参考" />
      <span data-official-surface style={{ background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)' }} />
      <span data-official-active style={{ background: 'var(--dsw-alias-interactive-bg-active)' }} />
    </div>
    <nav hidden>{kinds.flatMap(kind => ['character', 'preset'].flatMap(scope => [true, false].map(compact =>
      <button key={`${kind}:${scope}:${compact}`} data-editor={`${kind}:${scope}:${compact}`} onClick={() => setAddress({ kind, scope, compact })}>fixture</button>)))}</nav>
    <main data-current={`${kind}:${scope}:${compact}`} className={compact ? 'mobile-shell' : ''} style={{ height: '100vh', overflow: 'hidden' }}>
      <header style={{ flex: 'none', height: 60, padding: 16 }}>{subpage && <button data-fixture-back onClick={subpage.back}>返回</button>}编辑{scope === 'preset' ? '预设' : '角色'}</header>
      <div className={compact ? scope === 'preset' ? 'mobile-preset-editor' : 'mobile-character-editor' : ''}
        style={{ height: 'calc(100vh - 60px)', minHeight: 0, marginLeft: compact && scope === 'character' ? 76 : 0 }}>
        <EditorPresentationContext.Provider key={`${kind}:${scope}:${compact}`} value={presentation}>
          {kind === 'assets' ? <AssetToolbarFixture /> : kind === 'asset-items' ? (
            <NativeFrontendProvider connection={assetConnection}><CharacterAssetLibrary {...ownerProps} /></NativeFrontendProvider>
          ) : ['prompts', 'tools'].includes(kind) ? <PresetFixture kind={kind} />
            : kind === 'branches' ? <DynamicSettingsPanel characterId="synthetic-character" settingLibraries={service} />
            : kind === 'merge' ? <SettingLibraryManager initialAction="merge" characterId="synthetic-character" settingLibraries={service} library={service.value} onChange={() => {}} onClose={() => {}} onError={error => { throw new Error(error); }} />
            : kind === 'settings' ? <SettingLibraryPanel characterId="synthetic-character" settingLibraries={service} />
            : kind === 'variables' ? <VariableConfigPanel characterId="synthetic-character" variables={service} />
            : kind === 'regex' ? <RegexRulesPanel {...ownerProps} regexRules={service} />
            : <ScriptLibrariesPanel {...ownerProps} scriptLibraries={service} />}
        </EditorPresentationContext.Provider>
      </div>
    </main>
  </>;
}
installBrowserIconSprite();
createRoot(document.getElementById('root')).render(<Fixture />);
