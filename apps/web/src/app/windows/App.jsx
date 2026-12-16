import { MainPageErrorBoundary, MainWindow } from "./MainWindow.jsx";
import { ChatWindow } from "./ChatWindow.jsx";
import { CharacterEditorWindow } from "./CharacterEditorWindow.jsx";
import { CharacterManagerWindow } from "./CharacterManagerWindow.jsx";
import { CreatorStudioWindow } from "./CreatorStudioWindow.jsx";
import { PresetManagerWindow } from "./PresetManagerWindow.jsx";
import { PresetEditorWindow } from './PresetEditorWindow.jsx';
import { WebSearchProvider } from "../../modules/agentTools/index.js";
import { AppearanceProvider } from "../../modules/appearance/index.js";
import { DisplayPreferencesProvider } from "../../modules/settings/index.js";
import { OfficialMarkdownProvider } from "../../ui/messages/OfficialMarkdown.jsx";
import { ApplicationFrontendController, NativeFrontendProvider } from "../../modules/authorFrontend/index.js";
import { ProductLocaleProvider, useProductTranslation } from '../i18n/ProductLocaleContext.jsx';
import { CatalogSlotsContext } from '../../ui/ui/CatalogSlotsContext.jsx';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { installMainPluginNavigation } from '../services/pluginNavigation.js';
import { TitleBar, WindowControls } from './shell/components/TitleBar.jsx';
import { Avatar } from '../../ui/ui/Avatar.jsx';
import { appWindow } from '../services/windowControls.js';
import { StartupReady } from '../services/StartupReady.jsx';
import { FailureAlert } from '../../ui/ui/FailureAlert.jsx';

export default function App(props = {}) {
  const content = <OfficialMarkdownProvider component={props.markdownComponent}>
    <AppearanceProvider model={props.appearance}>
    <DisplayPreferencesProvider model={props.displayPreferences}>
      <WebSearchProvider model={props.webSearch}>
        <NativeFrontendProvider connection={props.frontendConnection} authorConnection={props.characterConfiguration?.scriptRuntimeConnection}>
        <ApplicationFrontendController slots={props.slots} subscribeSlots={props.subscribeSlots} navigation={props.navigation}>
          {navigation => <CatalogSlotsContext.Provider value={props.catalogSlots}>
            <AppContent {...props} navigation={navigation} />
          </CatalogSlotsContext.Provider>}
        </ApplicationFrontendController>
        </NativeFrontendProvider>
      </WebSearchProvider>
    </DisplayPreferencesProvider>
    </AppearanceProvider>
  </OfficialMarkdownProvider>;
  return <ProductLocaleProvider locale={props.locale}>
    {props.onStartupReady ? <MainPageErrorBoundary fallback={error => <div data-eleckoi-startup-error="">
      <FailureAlert failure={error} />
      <StartupReady onReady={props.onStartupReady} />
    </div>}>{content}</MainPageErrorBoundary> : content}
  </ProductLocaleProvider>;
}

const subscribeNoProfile = () => () => {};
const getNoProfile = () => null;

function PluginWindow({ entryId, instanceId, customCaption, navigation, persona }) {
  const tUi = useProductTranslation();
  const entry = navigation.items.find(item => item.hasPluginWindow && item.id === entryId);
  const title = entry?.label ?? tUi("插件");
  const [contentCaption, setContentCaption] = useState(false);
  const profile = useSyncExternalStore(persona?.subscribe ?? subscribeNoProfile,
    persona?.getSnapshot ?? getNoProfile)?.profile;
  const profileName = profile?.user_name || tUi('你');
  useEffect(() => { document.title = `${title} - ElecKoi`; }, [title]);
  return <div className="qq-shell" data-plugin-content-caption={entry && contentCaption ? '' : undefined}>
    {(!entry || !contentCaption) && <TitleBar title={title} />}
    <div className="plugin-window-content">
      {entry ? navigation.renderPluginWindow(entry.id, {
        instanceId, setContentCaption, windowControls: <WindowControls />, closeWindow: appWindow.close,
        windowActions: customCaption ? appWindow : undefined,
        profileName, profileAvatar: <Avatar src={profile?.user_avatar} name="" aria-hidden="true" />,
      }) : <p role="status">{tUi("插件尚未就绪。")}</p>}
    </div>
  </div>;
}

function AppContent({ renderWindow, ...windowProps } = {}) {
  useEffect(installMainPluginNavigation, []);
  const { conversations, characters, characterConfiguration, creatorStudio, models, persona, presets, settingsSections, navigation, rightbar, renderSettingsSection, renderLanguageSettings, renderTypographySettings, renderUserProfileEditor, renderCharacterPageSection, renderCharacterEditorSection, renderCharacterManager, renderConversationList, renderPresetEditorSection, renderPresetManager, renderRoleplay } = windowProps;
  const params = new URLSearchParams(window.location.search);
  if (params.get("view") === "plugin-window") {
    return <PluginWindow key={params.get("entry")} entryId={params.get("entry")} instanceId={params.get("instance") ?? undefined}
      customCaption={params.get("caption") === "custom"} navigation={navigation} persona={persona} />;
  }
  if (params.get("view") === "chat") {
    return <ChatWindow conversations={conversations} characters={characters} characterConfiguration={characterConfiguration}
      models={models} persona={persona} presets={presets} renderRoleplay={renderRoleplay} />;
  }
  if (params.get("view") === "character-editor") {
    return <CharacterEditorWindow characterCatalog={characters} characterConfiguration={characterConfiguration} renderCharacterEditorSection={renderCharacterEditorSection} />;
  }
  if (params.get("view") === "character-manager") {
    return <CharacterManagerWindow characterCatalog={characters} personaModel={persona} renderCharacterManager={renderCharacterManager} />;
  }
  if (params.get("view") === "preset-manager") {
    return <PresetManagerWindow presetCatalog={presets} renderPresetManager={renderPresetManager} />;
  }
  if (params.get('view') === 'preset-editor') return <PresetEditorWindow presetCatalog={presets} characterConfiguration={characterConfiguration} renderPresetEditorSection={renderPresetEditorSection} />;
  if (params.get("view") === "creator-studio-nodes") {
    return <CreatorStudioWindow characterCatalog={characters} projectCatalog={creatorStudio} models={models} presetCatalog={presets} rightbar={rightbar}
      nativeFrame={windowProps.nativeFrame}
      navigation={navigation}
      renderCreatorStudioConversation={windowProps.renderCreatorStudioConversation} />;
  }

  const fallback = <MainWindow nativeFrame={windowProps.nativeFrame} onStartupReady={windowProps.onStartupReady} conversations={conversations} characters={characters} characterConfiguration={characterConfiguration} models={models} persona={persona} presets={presets}
    creatorStudio={creatorStudio} renderCreatorStudioConversation={windowProps.renderCreatorStudioConversation}
    localConnection={windowProps.localConnection} settingsSections={settingsSections} navigation={navigation} renderSettingsSection={renderSettingsSection} renderLanguageSettings={renderLanguageSettings}
    renderTypographySettings={renderTypographySettings}
    renderUserProfileEditor={renderUserProfileEditor} renderCharacterPageSection={renderCharacterPageSection}
    renderConversationList={renderConversationList} renderPresetEditorSection={renderPresetEditorSection}
    renderRoleplay={renderRoleplay} />;
  return renderWindow?.(windowProps, fallback) ?? fallback;
}
