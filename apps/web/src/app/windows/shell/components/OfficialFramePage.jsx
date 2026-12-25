import { createPortal } from 'react-dom';
import { useMainPageView } from '../../MainPageContext.jsx';
import { PluginCenterSurface } from './PluginCenter.jsx';
import { TitleBar } from './TitleBar.jsx';

/** Only product presentation; DSH AppFrame owns the columns and their lifecycle. */
export function OfficialFramePage({ sidePanel, mainPanel, renderPluginPanel, overlays, panelId }) {
  const view = useMainPageView();
  if (renderPluginPanel) mainPanel = renderPluginPanel({
    sidebarTarget: view.sidebarTarget,
    sidebarShown: view.sidebar.shown,
    captionTarget: view.captionTarget,
    openPluginWindow: view.openPluginWindow && ((instanceId, options) => view.openPluginWindow(panelId, instanceId, options)),
  });
  if (view.renderFramePage) return view.renderFramePage({ mainPanel, overlays, panelId });
  if (panelId === 'plugins') return <>
    <PluginCenterSurface onNotify={view.chat.notify}>{mainPanel}</PluginCenterSurface>
    {overlays}
  </>;
  return <>
    {view.sidebarTarget && createPortal(sidePanel, view.sidebarTarget)}
    <section className="main-panel-shell" aria-label={view.tUi('主功能界面')}>
      <TitleBar splitSurface desktopMenu={!view.sidebar.shown} showWindowControls={false}
        sidePanelCollapsed={!view.sidebar.shown} onToggleSidePanel={view.sidebar.shown ? undefined : view.navigation.toggleSidebar} />
      <div className="main-panel-content" data-desktop-page-content="">{mainPanel}</div>
    </section>
    {overlays}
  </>;
}
