import { SettingsPanel } from "../../../../../apps/web/src/modules/settings/index.js";
import { useMainPageView } from "../../../../../apps/web/src/app/windows/MainPageContext.jsx";
import { useSyncExternalStore } from "react";

export function SettingsPage() {
  const view = useMainPageView();
  const { chat, appearance, appUpdates, settingsSections, renderSettingsSection, renderLanguageSettings, renderTypographySettings, renderUserProfileEditor, panelState, changeActiveSection, renderLayout } = view;
  const settingsPage = useSyncExternalStore(panelState.subscribe, panelState.getSettingsPage, panelState.getSettingsPage);
  return <SettingsPanel
    activePage={settingsPage}
    onPageChange={panelState.setSettingsPage}
    persona={chat.persona}
    onUpdateUserProfile={chat.updateUserProfile}
    renderUserProfileEditor={renderUserProfileEditor}
    chatDisplay={appearance.chatDisplay}
    onChatDisplayChange={appearance.changeChatDisplay}
    appearanceMode={appearance.appearanceMode}
    onAppearanceModeChange={appearance.changeAppearanceMode}
    sidebarCharacterArtwork={appearance.sidebarCharacterArtwork}
    onSidebarCharacterArtworkChange={appearance.changeSidebarCharacterArtwork}
    appUpdates={appUpdates}
    localConnection={view.localConnection}
    settingsSections={settingsSections}
    renderSettingsSection={renderSettingsSection}
    renderLanguageSettings={renderLanguageSettings}
    renderTypographySettings={renderTypographySettings}
    onClosePluginSection={() => changeActiveSection("messages")}
    renderLayout={renderLayout}
  />;
}
