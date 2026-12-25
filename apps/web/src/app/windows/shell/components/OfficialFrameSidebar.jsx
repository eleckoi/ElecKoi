import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useMainPageView } from '../../MainPageContext.jsx';
import { SidePanelShell } from './SidePanelShell.jsx';
import { WorkspaceSidebarSurface } from './SidebarContent.jsx';
import { SidebarRail } from './SidebarRail.jsx';

/** Product sidebar content within the actual DSH frame's resolved column. */
export function OfficialFrameSidebar({ collapsed, width, drawer, renderSidebarSlot, workspaceSidebar }) {
  const view = useMainPageView();
  const expandedWidth = useRef(width);
  if (!collapsed) expandedWidth.current = width;
  useLayoutEffect(() => {
    view.navigation.reportSidebar({ shown: !collapsed, width, drawer });
  }, [view.navigation, collapsed, width, drawer]);
  if (view.renderFrameSidebar) return view.renderFrameSidebar(renderSidebarSlot, workspaceSidebar, { collapsed, width, drawer });
  const { activeSection } = view.chat;
  const pluginPanel = view.navigation.items?.some(item => item.id === activeSection && item.hasPluginWindow && !item.opensWindow);
  const workspace = ['conversation', 'creatorStudio', 'schedules'].includes(activeSection)
    || !pluginPanel && !view.navigation.productPanelIds.includes(activeSection) && activeSection !== 'plugins';
  const showFooter = activeSection !== 'character';
  return <>
    {view.railTarget && createPortal(<SidebarRail {...view.railProps} renderSidebarSlot={renderSidebarSlot} />, view.railTarget)}
    {activeSection === 'plugins' ? null : workspace ? <WorkspaceSidebarSurface collapsed={collapsed} renderSidebarSlot={renderSidebarSlot}>
      {workspaceSidebar}
    </WorkspaceSidebarSurface>
      : <SidePanelShell collapsed={collapsed} contentWidth={expandedWidth.current} onCollapse={view.navigation.closeSidebar}
          renderSidebarSlot={renderSidebarSlot} showFooter={showFooter} desktopMenu>
        <div ref={view.setSidebarTarget} className="official-product-sidebar-target" />
      </SidePanelShell>}
  </>;
}
