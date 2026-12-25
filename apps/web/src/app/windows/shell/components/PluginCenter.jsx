import { localizeUiCopy } from "../../../i18n/productCopy.js";
import { useProductTranslation } from "../../../i18n/ProductLocaleContext.jsx";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { TitleBar } from "./TitleBar.jsx";
import {
  PluginArtworkDefault,
  PluginArtworkLoop,
  PluginArtworkSearch,
  PluginArtworkSubagent,
  PluginArtworkTerminal,
} from "../../../../ui/icons/dshPluginArtwork.jsx";
import { ChevronRightIcon } from "../../../../ui/icons/index.jsx";
import { SidebarSectionHeader } from "../../../../ui/ui/SidebarSectionHeader.jsx";
import { useSidebarListScroll } from "../../../../ui/hooks/useSidebarListScroll.js";
import { SidebarScrollArea } from "../../../../ui/ui/SidebarScrollArea.jsx";
import { useCatalogSlots } from "../../../../ui/ui/CatalogSlotsContext.jsx";
import { useSidebarGroupCollapse } from "../../../../ui/hooks/useSidebarGroupCollapse.js";
import { LIST_COLLAPSE_AREAS, usePersistentCollapseState } from "../../../../modules/settings/index.js";
import "../styles/plugin-center.css";

const GROUPS = [
  { id: "official", label: "DSH 官方插件" },
  { id: "eleckoi", label: "ElecKoi 内置插件" },
  { id: "installed", label: "用户安装插件" },
];
const GROUP_IDS = GROUPS.map((group) => group.id);

const ITEM_ARTWORK = {
  shell: PluginArtworkTerminal,
  "agent-loop": PluginArtworkLoop,
  subagent: PluginArtworkSubagent,
  "web-search": PluginArtworkSearch,
};

function PluginIcon({ item }) {
  const [failedSource, setFailedSource] = useState("");
  const Artwork = item.kind === "item" ? ITEM_ARTWORK[item.id] || PluginArtworkDefault : PluginArtworkDefault;
  return <span className="plugin-list-icon">
    {item.icon && item.icon !== failedSource
      ? <img src={item.icon} alt="" onError={() => setFailedSource(item.icon)} />
      : <Artwork size={22} />}
  </span>;
}

export { applySidebarListWheel as applyPluginListWheel } from "../../../../ui/hooks/useSidebarListScroll.js";

export function PluginListPanel({ onNotify }) {
  const tUi = useProductTranslation();
  const { render } = useCatalogSlots();
  const [entries, setEntries] = useState([]);
  const [keyword, setKeyword] = useState("");
  const [collapsed, setCollapsed, collapseStateReady] = usePersistentCollapseState(
    LIST_COLLAPSE_AREAS.plugins,
    {},
    GROUP_IDS,
  );
  const [selectedId, setSelectedId] = useState("");
  const [status, setStatus] = useState("loading");
  const scrollRef = useSidebarListScroll();
  const keepCollapsedHeading = useSidebarGroupCollapse(collapsed);

  useEffect(() => {
    const receive = (event) => {
      setEntries(event.detail?.entries || []);
      setSelectedId(event.detail?.selected || "");
      setStatus(event.detail?.status || "loading");
    };
    window.addEventListener("eleckoi:dsh-plugins:state", receive);
    window.dispatchEvent(new Event("eleckoi:dsh-plugins:request"));
    return () => {
      window.removeEventListener("eleckoi:dsh-plugins:state", receive);
    };
  }, []);

  const filtered = useMemo(() => {
    const key = keyword.trim().toLocaleLowerCase();
    return entries.filter((item) => !key || item.name.toLocaleLowerCase().includes(key));
  }, [entries, keyword]);

  function select(item) {
    const result = { id: item.id, kind: item.kind, opened: false, error: null };
    window.dispatchEvent(new CustomEvent("eleckoi:dsh-plugins:select", { detail: result }));
    if (result.opened) setSelectedId(`${item.kind}:${item.id}`);
    else onNotify("error", result.error || tUi("插件详情暂时无法打开"));
  }

  function add() {
    const result = { opened: false, error: null };
    window.dispatchEvent(new CustomEvent("eleckoi:dsh-plugins:add", { detail: result }));
    if (result.opened) setSelectedId("");
    else onNotify("error", result.error || tUi("添加插件入口暂时无法打开"));
  }

  const error = status === "error" ? tUi("插件列表加载失败") : "";
  const fallback = <aside className="character-list-panel plugin-list-panel" aria-label={tUi("插件列表")}>
    <SidebarSectionHeader title={tUi("插件")} value={keyword} onValueChange={setKeyword} placeholder={tUi("搜索插件名称")}
      createLabel={tUi("添加插件")} onCreate={add} />
    <SidebarScrollArea ref={scrollRef} className="character-list-scroll preset-list-scroll">
      {collapseStateReady ? localizeUiCopy(GROUPS, tUi).map((group) => {
        const items = filtered.filter((entry) => entry.group === group.id);
        const isCollapsed = Boolean(collapsed[group.id]);
        return <section className="character-group-block preset-list-group" key={group.id}>
          <button type="button" className="character-group-row preset-group-heading" aria-expanded={!isCollapsed} onClick={(event) => {
            if (!isCollapsed) keepCollapsedHeading(event.currentTarget);
            setCollapsed((current) => ({ ...current, [group.id]: !current[group.id] }));
          }}>
            <span><span className={`character-group-toggle${isCollapsed ? " collapsed" : ""}`}><ChevronRightIcon /></span>{group.label}</span>
            <em>{items.length}</em>
          </button>
          {!isCollapsed ? <div className="character-contact-list preset-list-rows">
            {items.map((item) => <button type="button" key={`${item.kind}:${item.id}`} className={`character-contact-row plugin-list-row${selectedId === `${item.kind}:${item.id}` ? " active" : ""}`} onClick={() => select(item)} title={item.name}>
              <PluginIcon item={item} />
              <span className="character-contact-copy"><strong>{item.name}</strong></span>
            </button>)}
          </div> : null}
        </section>;
      }) : null}
      {error ? <p className="preset-list-state is-error">{error}</p> : null}
    </SidebarScrollArea>
  </aside>;
  return render('eleckoi.plugin.page.list', {
    query: keyword, onQueryChange: setKeyword,
    entries: filtered.map(({ id, kind, name, icon, group }) => ({ id, kind, name, icon, group })),
    selectedKey: selectedId, status, error, onAdd: add,
    onSelect: (kind, id) => {
      const item = entries.find(item => item.kind === kind && item.id === id);
      if (item) select(item);
    },
  }, fallback);
}

const noListExtension = { subscribe: () => () => {}, getSnapshot: () => false };

export function PluginCenterSurface({ children, onNotify }) {
  const tUi = useProductTranslation();
  const { pluginList = noListExtension } = useCatalogSlots();
  const customList = useSyncExternalStore(pluginList.subscribe, pluginList.getSnapshot);
  const [collapsed, setCollapsed] = useState(false);
  const toggleRef = useRef(null);
  useEffect(() => {
    const toggle = () => {
      const button = toggleRef.current;
      if (button?.getClientRects().length) button.click();
    };
    window.addEventListener("eleckoi:dsh-plugins:toggle-list", toggle);
    return () => window.removeEventListener("eleckoi:dsh-plugins:toggle-list", toggle);
  }, []);
  return <section className="main-panel-shell plugin-center-page" aria-label={tUi("插件中心")}
    data-list-collapsed={collapsed || undefined} data-custom-list={customList || undefined}>
    <TitleBar splitSurface desktopMenu showWindowControls={false} sidePanelToggleRef={toggleRef}
      sidePanelCollapsed={collapsed} onToggleSidePanel={() => setCollapsed(value => !value)} />
    <div className="main-panel-content" data-desktop-page-content="">
      {customList && <div className="plugin-list-extension"><PluginListPanel onNotify={onNotify} /></div>}
      <div className="plugin-center-surface" data-eleckoi-plugin-panel>{children}</div>
    </div>
  </section>;
}
