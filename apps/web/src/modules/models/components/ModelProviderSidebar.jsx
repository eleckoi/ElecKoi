import { localizeUiCopy } from "../../../app/i18n/productCopy.js";
import { useProductTranslation } from "../../../app/i18n/ProductLocaleContext.jsx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRightIcon, PlusIcon, TrashIcon } from "../../../ui/icons/index.jsx";
import { SidebarSectionHeader } from "../../../ui/ui/SidebarSectionHeader.jsx";
import { SidebarScrollArea } from "../../../ui/ui/SidebarScrollArea.jsx";
import { useCatalogSlots } from "../../../ui/ui/CatalogSlotsContext.jsx";
import { useSidebarGroupCollapse } from "../../../ui/hooks/useSidebarGroupCollapse.js";
import { useSidebarGroupDrag } from "../../../ui/hooks/useSidebarGroupDrag.js";
import { FailureAlert } from "../../../ui/ui/FailureAlert.jsx";
import { builtinProviderItems, filterProviderItems, modelProviderSections } from "../model/modelProviderCatalog.js";
import { ProviderLogo } from "./ProviderLogo.jsx";

export function ModelProviderSidebar({
  providerItems,
  createProviderItems,
  activeProviderId,
  collapsedGroups,
  collapseStateReady,
  onToggle,
  onSelect,
  onCreate,
  onRequestDelete,
  reorderableIds = [],
  onReorder,
  sortError,
  builtinProviders = [],
}) {
  const tUi = useProductTranslation();
  const { render } = useCatalogSlots();
  const [query, setQuery] = useState("");
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [providerMenu, setProviderMenu] = useState(null);
  const createMenuRef = useRef(null);
  const keepCollapsedHeading = useSidebarGroupCollapse(collapsedGroups, '.model-config-list');
  const visibleItems = useMemo(() => filterProviderItems(providerItems, query), [providerItems, query]);
  const visibleGroups = useMemo(() => localizeUiCopy(modelProviderSections, tUi)
    .map((section) => ({ ...section, items: visibleItems.filter((item) => item.section === section.id) }))
    .filter((section) => section.items.length), [visibleItems, tUi]);
  const createGroups = useMemo(() => localizeUiCopy(modelProviderSections, tUi)
    .map((section) => ({ ...section, items: createProviderItems.filter((item) => item.section === section.id) }))
    .filter((section) => section.items.length), [createProviderItems, tUi]);

  useEffect(() => {
    if (!createMenuOpen) return undefined;
    const closeMenu = (event) => {
      if (event.type === "keydown" && event.key !== "Escape") return;
      if (event.type === "pointerdown" && createMenuRef.current?.contains(event.target)) return;
      setCreateMenuOpen(false);
    };
    window.addEventListener("pointerdown", closeMenu);
    window.addEventListener("keydown", closeMenu);
    return () => {
      window.removeEventListener("pointerdown", closeMenu);
      window.removeEventListener("keydown", closeMenu);
    };
  }, [createMenuOpen]);

  function openProviderMenu(event, provider) {
    event.preventDefault();
    event.stopPropagation();
    setCreateMenuOpen(false);
    if (provider.fixed !== false) {
      setProviderMenu(null);
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const openedFromKeyboard = event.clientX === 0 && event.clientY === 0;
    setProviderMenu({
      provider,
      trigger: event.currentTarget,
      x: openedFromKeyboard ? bounds.left + 24 : event.clientX,
      y: openedFromKeyboard ? bounds.top + 24 : event.clientY,
    });
  }

  const fallback = (
    <aside className="model-config-sidebar">
      <div className="model-sidebar-tools">
        <div className="sidebar-library-create" ref={createMenuRef}>
          <button type="button" data-dsh-control aria-label={tUi("新建模型配置")} aria-haspopup="menu" aria-expanded={createMenuOpen}
            onPointerDown={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); setCreateMenuOpen(current => !current); }}>
            <PlusIcon /><span>{tUi("新建模型配置")}</span>
          </button>
          {createMenuOpen ? (
            <div className="model-provider-create-menu" role="menu" aria-label={tUi("新建模型配置")}>
              <button type="button" role="menuitem" onClick={() => { setCreateMenuOpen(false); onCreate('custom'); }}>
                <ProviderLogo provider={createProviderItems.find(item => item.id === 'custom')} className="model-create-provider-icon" />
                <b>{tUi("自定义提供商")}</b>
              </button>
              <div className="model-provider-create-group">
                <span>{tUi("内置提供商")}</span>
                <select aria-label={tUi("从 DSH 目录选择")} value="" onChange={event => { if (event.target.value) { onCreate(event.target.value); setCreateMenuOpen(false); } }}>
                  <option value="" disabled>{tUi("从 DSH 目录选择")}</option>
                  {builtinProviderItems(builtinProviders).map(route => <option key={route.provider} value={route.provider}>{route.displayName || route.provider}</option>)}
                </select>
              </div>
              {createGroups.filter(section => section.id === 'image').map((section) => (
                <div className="model-provider-create-group" key={section.id}>
                  <span>{section.label}</span>
                  {section.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        onCreate(item.id);
                      }}
                    >
                      <ProviderLogo provider={item} className="model-create-provider-icon" />
                      <b>{item.label}</b>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ) : null}
        </div>
        <SidebarSectionHeader compact title={tUi("模型")} value={query} onValueChange={setQuery}
          placeholder={tUi("搜索模型配置名称")} searchLabel={tUi("搜索模型配置")}
          onSearchFocus={() => setCreateMenuOpen(false)} />
        <FailureAlert failure={sortError} context={tUi("保存显示偏好失败。")} className="model-parameter-error" />
      </div>
      <SidebarScrollArea className="model-config-list">
        {collapseStateReady ? visibleGroups.map((section) => {
          const collapsed = collapsedGroups?.[section.id] === true;
          const showProviderList = !collapsed || Boolean(query.trim());
          return (
            <div className="model-group-block" key={section.id}>
              <button className="model-group-row" type="button" aria-expanded={showProviderList} onClick={(event) => {
                if (showProviderList) keepCollapsedHeading(event.currentTarget);
                onToggle(section.id);
              }}>
                <span>
                  <i className={`model-group-toggle ${collapsed ? "collapsed" : ""}`}>
                    <ChevronRightIcon />
                  </i>
                  {section.label}
                </span>
                <em>{section.items.length}</em>
              </button>
              {showProviderList ? (
                <ModelProviderRows items={section.items} activeProviderId={activeProviderId}
                  reorderableIds={reorderableIds} onReorder={query.trim() ? undefined : onReorder}
                  onSelect={id => { setProviderMenu(null); onSelect(id); }} onContextMenu={openProviderMenu} />
              ) : null}
            </div>
          );
        }) : null}
        {collapseStateReady && !visibleGroups.length ? <p className="model-provider-empty">{tUi("没有匹配的模型配置")}</p> : null}
      </SidebarScrollArea>
      {providerMenu ? (
        <ModelProviderContextMenu
          menu={providerMenu}
          onClose={() => setProviderMenu(null)}
          onDelete={() => {
            const { provider, trigger } = providerMenu;
            setProviderMenu(null);
            onRequestDelete?.(provider, trigger);
          }}
        />
      ) : null}
    </aside>
  );
  const creatableProviders = [
    ...createProviderItems.map(({ id, label, section }) => ({ id, label, section })),
    ...builtinProviderItems(builtinProviders).map(({ provider, displayName }) => ({
      id: provider, label: displayName || provider, section: 'general',
    })),
  ];
  return render('eleckoi.model.page.list', {
    query, onQueryChange: setQuery, activeConfigId: activeProviderId,
    ready: collapseStateReady,
    items: visibleItems.map(({ id, label, section, config }) => ({
      id, label, section, providerId: config.provider, modelId: config.model,
    })),
    creatableProviders,
    onSelect,
    onCreate: providerId => {
      if (creatableProviders.some(item => item.id === providerId)) onCreate(providerId);
    },
    onRequestDelete: (id, trigger) => {
      const item = providerItems.find(item => item.id === id && item.fixed === false);
      if (item) onRequestDelete?.(item, trigger);
    },
  }, fallback);
}

function ModelProviderRows({ items, activeProviderId, reorderableIds, onReorder, onSelect, onContextMenu }) {
  const tUi = useProductTranslation();
  const savedIds = new Set(reorderableIds);
  const sortableIds = onReorder ? items.filter(item => !item.config.draftKey && savedIds.has(item.id)).map(item => item.id) : [];
  const dragFor = useSidebarGroupDrag(sortableIds, sortableIds.length > 1 ? onReorder : undefined);
  return <div className="model-provider-list">{items.map(item => {
    const { dragging, props: { onKeyDown, ...dragProps } } = dragFor(item.id);
    return <button key={item.id} type="button"
      className={`model-config-provider ${activeProviderId === item.id ? "active" : ""}`}
      {...dragProps} data-sorting={dragging || undefined} title={dragProps.draggable ? tUi("拖动排序") : undefined}
      onClick={() => onSelect(item.id)} onContextMenu={event => onContextMenu(event, item)}
      onKeyDown={event => {
        onKeyDown?.(event);
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) onContextMenu(event, item);
      }}>
      <span className="model-provider-logo"><ProviderLogo provider={item} className="model-provider-icon" /></span>
      <span className="model-provider-copy"><b>{item.label}</b><em>{item.summary}</em></span>
    </button>;
  })}</div>;
}

function ModelProviderContextMenu({ menu, onClose, onDelete }) {
  const tUi = useProductTranslation();
  const menuRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const element = menuRef.current;
    const bounds = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - bounds.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - bounds.height - 8))}px`;
    element.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    function closeOutside(event) {
      if (!menuRef.current?.contains(event.target)) closeRef.current();
    }
    function close() {
      closeRef.current();
    }
    document.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", closeOutside, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", closeOutside, true);
    };
  }, []);

  return createPortal(
    <div
      ref={menuRef}
      className="model-provider-context-menu"
      role="menu"
      aria-label={tUi("{value0}的操作", {value0: menu.provider.label})}
      style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Escape" || event.key === "Tab") {
          event.preventDefault();
          onClose();
          menu.trigger?.focus();
        }
      }}
    >
      <button type="button" role="menuitem" onClick={onDelete}>
        <TrashIcon aria-hidden="true" />
        <span>{tUi("删除配置")}</span>
      </button>
    </div>,
    document.body,
  );
}
