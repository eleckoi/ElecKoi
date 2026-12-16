// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import { CommunityDialog } from "../../src/app/windows/shell/components/CommunityDialog.jsx";
import { SidebarRail } from "../../src/app/windows/shell/components/SidebarRail.jsx";
import { CommunityNavIcon, CreatorStudioNavIcon, MessageNavIcon, ModelNavIcon, PersonNavIcon, PresetNavIcon } from "../../src/ui/icons/navIcons.jsx";
import { ELECKOI_QQ_GROUP_NUMBER } from "../../../../packages/shared/src/foundation/community";

vi.stubGlobal("React", React);
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
afterAll(() => vi.unstubAllGlobals());

describe("community navigation", () => {
  it("keeps each product icon and its active-layer styling", () => {
    const icons = {
      messages: MessageNavIcon,
      character: PersonNavIcon,
      presets: PresetNavIcon,
      creatorStudio: CreatorStudioNavIcon,
      community: CommunityNavIcon,
      model: ModelNavIcon,
    };
    const html = renderToStaticMarkup(
      <SidebarRail
        activeSection="messages"
        navigationItems={[
          { id: "messages", label: "消息", productIcon: true },
          { id: "character", label: "角色列表", productIcon: true },
          { id: "presets", label: "预设", productIcon: true },
          { id: "plugins", label: "插件" },
          { id: "creatorStudio", label: "AI创作工作室", action: true, productIcon: true },
          { id: "community", label: "社区", action: true, productIcon: true },
          { id: "model", label: "模型配置", productIcon: true },
        ]}
        renderSidebarSlot={(name, owner, options) => {
          if (name === "sidebar.panellist") {
            const Icon = icons[options.only];
            return Icon ? <Icon /> : null;
          }
          return owner.content;
        }}
        onSectionChange={() => {}}
        onNavigationAction={() => {}}
        onOpenSettings={() => {}}
      />,
    );

    expect(html.match(/class="message-nav-icon"/g)).toHaveLength(2);
    expect(html).toContain('class="preset-nav-agent"');
    expect(html).toContain('class="creator-studio-nav"');
    expect(html).toContain('class="creator-studio-star"');
    expect(html).toContain('width="19"');
    expect(html).toContain('class="community-nav-group"');
    expect(html).toContain('class="model-nav-cube"');
    expect(html.match(/data-icon="dsw-icon-plugin-pinwheel-outline-medium"/g)).toHaveLength(2);
    expect(html).toContain('data-icon="dsw-icon-settings-outline-regular"');
    expect(html).not.toContain('plugin-nav-filled');
    expect(html).toContain('class="rail-icon-layer active-fill"');
  });

  it("places the creator studio immediately above community and model settings", () => {
    const html = renderToStaticMarkup(
      <SidebarRail
        activeSection="messages"
        navigationItems={[
          { id: "messages", label: "消息", order: -40 },
          { id: "creatorStudio", label: "AI创作工作室", order: 10, action: true },
          { id: "community", label: "社区", order: 20, action: true },
          { id: "model", label: "模型配置", order: 30 },
        ]}
        onSectionChange={() => {}}
        onNavigationAction={() => {}}
        onOpenProfile={() => {}}
        onOpenSettings={() => {}}
      />,
    );

    expect(html.indexOf('aria-label="AI创作工作室"')).toBeGreaterThan(-1);
    expect(html.indexOf('aria-label="社区"')).toBeGreaterThan(-1);
    expect(html.indexOf('aria-label="AI创作工作室"')).toBeLessThan(html.indexOf('aria-label="社区"'));
    expect(html.indexOf('aria-label="社区"')).toBeLessThan(html.indexOf('aria-label="模型配置"'));
  });

  it("renders a DSH-contributed panel in the rail without a product route", () => {
    const html = renderToStaticMarkup(
      <SidebarRail
        activeSection="extension-page"
        navigationItems={[
          { id: "messages", label: "消息", order: -40, icon: "messages" },
          { id: "extension-page", label: "扩展页面", order: 5, icon: "extension-page" },
        ]}
        onSectionChange={() => {}}
        onNavigationAction={() => {}}
        onOpenProfile={() => {}}
        onOpenSettings={() => {}}
      />,
    );

    expect(html).toContain('aria-label="扩展页面"');
    expect(html).toContain('data-icon="dsw-icon-plugin-pinwheel-outline-medium"');
    expect(html).toContain('aria-label="扩展页面" aria-current="page"');
    expect(html).not.toContain('aria-label="插件"');
  });

  it("shows the current ElecKoi QQ group with a copy action only", async () => {
    const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
    try {
      await act(async () => root.render(<CommunityDialog open onClose={() => {}} onNotify={() => {}} />));
      expect(document.querySelector('[role="dialog"]').textContent).toContain(ELECKOI_QQ_GROUP_NUMBER);
      expect(document.body.textContent).toContain('复制群号');
      expect(document.body.textContent).not.toContain('加入QQ群');
      expect(host.querySelector('[role="dialog"]')).toBeNull();
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
});
