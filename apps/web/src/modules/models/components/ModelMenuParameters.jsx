import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, Tag, Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import { MainPageContext } from '../../../app/windows/MainPageContext.jsx';
import { useProductTranslation } from '../../../app/i18n/ProductLocaleContext.jsx';
import { ModelIdentityIcon } from './ModelIdentityIcon.jsx';
import { ModelParametersSection } from './ModelParametersSection.jsx';
import { modelParameterState } from '../model/modelConfigDraft.js';
import { useModelCapabilities } from '../hooks/useModelCapabilities.js';
import { UnsavedChangesDialog } from '../../../ui/ui/UnsavedChangesDialog.jsx';
import { FailureAlert } from '../../../ui/ui/FailureAlert.jsx';

// Unsaved drafts follow the catalog lifetime until explicitly saved or cancelled.
const parameterEdits = new WeakMap();

export function ModelLabel({ provider, model, placement, catalog, resolveText }) {
  const isTrigger = placement === 'trigger';
  const badge = model.badge && <Tag className="model-selection-badge" tone={model.badge.tone}>{resolveText(model.badge.text)}</Tag>;
  return <span className="model-selection-label">
    {isTrigger && (badge || <ModelTriggerIcon modelId={model.id} providerId={provider.id} catalog={catalog} />)}
    <span className="model-selection-name">{model.name}</span>
    {!isTrigger && badge}
  </span>;
}

function useModelIconProvider(catalog, providerId) {
  return useSyncExternalStore(catalog.subscribe, () => {
    if (providerId === 'deepseek-account' || providerId === 'deepseek-official') return 'deepseek';
    const config = catalog.getSnapshot().configs.find(item => item.id === providerId);
    return config?.builtin ? providerId : config?.provider || providerId;
  });
}

function ModelTriggerIcon({ modelId, providerId, catalog }) {
  const iconProvider = useModelIconProvider(catalog, providerId);
  return <ModelIdentityIcon modelName={modelId} providerId={iconProvider} className="model-trigger-identity" />;
}

export function ModelProviderLabel({ provider, catalog }) {
  const iconProvider = useModelIconProvider(catalog, provider.id);
  return <span className="model-provider-label">
    <ModelIdentityIcon providerId={iconProvider} className="model-provider-identity" />
    <span>{provider.name}</span>
  </span>;
}

export function ModelMenuParametersTrigger({ provider, model, itemRef, cellClassName, labelClassName, valueClassName, openPane, catalog }) {
  const tUi = useProductTranslation();
  const snapshot = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot);
  if (!snapshot.configs.find(item => item.id === provider.id)?.model_options?.some(item => item.id === model.id)) return null;
  const title = tUi('参数');
  return <button ref={itemRef} type="button" role="menuitem" className={cellClassName} data-model-menu-pane="eleckoi-parameters"
    onClick={() => openPane({ key: 'eleckoi-parameters', title })}>
    <span className={labelClassName}>{title}</span><span className={valueClassName} />
    <IconChevronRightOutlineRegular size={12} />
  </button>;
}

export function ModelMenuParameters(props) {
  if (!props.provider || !props.model) return null;
  return <ParameterEditor key={JSON.stringify([props.sessionId, props.provider.id, props.model.id])} {...props} />;
}

function ParameterEditor({ sessionId, provider, model, back, registerLeaveGuard, catalog }) {
  const tUi = useProductTranslation();
  const view = useContext(MainPageContext);
  const snapshot = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot);
  const parameterStore = useMemo(() => catalog.sessionParameters(sessionId), [catalog, sessionId]);
  const projectedParameters = useSyncExternalStore(parameterStore.subscribe, parameterStore.getSnapshot, parameterStore.getSnapshot);
  const [loadedParameters, setLoadedParameters] = useState(null), [loadingError, setLoadingError] = useState(null);
  const parameters = loadedParameters && (!projectedParameters || loadedParameters.revision > projectedParameters.revision) ? loadedParameters : projectedParameters;
  useEffect(() => {
    let active = true;
    void catalog.readSessionModelParameters(sessionId).then(value => { if (active) { setLoadedParameters(value); setLoadingError(null); } }, error => { if (active) setLoadingError(error); });
    return () => { active = false; };
  }, [catalog, sessionId]);
  const config = snapshot.configs.find(item => item.id === provider.id);
  const key = JSON.stringify([sessionId, provider.id, model.id]);
  if (!parameterEdits.has(catalog)) parameterEdits.set(catalog, new Map());
  const drafts = parameterEdits.get(catalog);
  const [, refresh] = useState(0), [failure, setFailure] = useState(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const pendingLeave = useRef(null), leaving = useRef(false);
  const savedEdit = drafts.get(key);
  const edit = useRef(savedEdit || { patch: {}, generation: 0, error: null });
  const mounted = useRef(true);
  const fieldsRef = useRef(null);
  const backButton = useRef(null);
  const callbacks = useRef({ catalog, notify: view?.chat?.notify });
  callbacks.current = { catalog, notify: view?.chat?.notify };
  const catalogOption = config?.model_options?.find(item => item.id === model.id);
  const option = catalogOption && { ...catalogOption, ...parameters?.entries[JSON.stringify([provider.id, model.id])] };
  const activeOption = option && { ...option, ...edit.current.patch };
  if (activeOption) {
    const overrides = new Set(catalogOption.overrideFields || []);
    for (const [field, key] of [['contextWindowTokens', 'contextWindow'], ['maxOutputTokens', 'maxTokens']]) {
      if (activeOption[field] == null) overrides.delete(key); else overrides.add(key);
    }
    activeOption.overrideFields = [...overrides];
    activeOption.catalogDefaults = { ...catalogOption.catalogDefaults, contextWindowTokens: catalogOption.catalogDefaults?.contextWindowTokens || catalogOption.contextWindowTokens };
  }
  const form = { ...config, model: model.id, model_options: (config?.model_options || []).map(item => item.id === model.id ? activeOption : item) };
  const state = modelParameterState(form, config?.provider);
  const capabilities = useModelCapabilities(form);
  async function save(proceed) {
    const draft = edit.current;
    if (!parameters || loadingError || !Object.keys(draft.patch).length || draft.pending != null || state.parameterError) return;
    const generation = draft.generation, patch = { ...draft.patch };
    draft.pending = generation;
    const task = Promise.resolve().then(() => callbacks.current.catalog.saveSessionModelParameters(sessionId, provider.id, model.id, patch, draft.revision ?? parameters.revision));
    draft.task = task;
    refresh(value => value + 1);
    try {
      const saved = await task;
      if (mounted.current) setLoadedParameters(saved);
      if (draft.generation === generation) {
        draft.patch = {}; draft.error = null;
        drafts.delete(key);
        if (mounted.current) {
          pendingLeave.current = null; leaving.current = false; setConfirmLeave(false);
          draft.pending = null;
          (proceed ?? back)();
        }
      }
    } catch (error) {
      if (draft.generation === generation) draft.error = error;
      callbacks.current.notify?.('error', error);
      if (mounted.current) setFailure(error);
    } finally {
      if (draft.pending === generation) draft.pending = null;
      if (mounted.current) refresh(value => value + 1);
    }
  }
  useEffect(() => {
    mounted.current = true;
    backButton.current?.focus();
    const changed = () => { if (mounted.current) refresh(value => value + 1); };
    edit.current.task?.then(changed, changed);
    return () => { mounted.current = false; };
  }, []);
  function requestLeave(action) {
    if (leaving.current || edit.current.pending != null) return;
    if (!Object.keys(edit.current.patch).length) { action(); return; }
    leaving.current = true; pendingLeave.current = action; setConfirmLeave(true);
  }
  const requestLeaveRef = useRef(requestLeave);
  requestLeaveRef.current = requestLeave;
  useEffect(() => registerLeaveGuard?.(action => requestLeaveRef.current(action)), [registerLeaveGuard]);
  useEffect(() => {
    const scroll = fieldsRef.current?.closest('.scrollable');
    if (!scroll) return;
    let idle;
    const show = () => {
      scroll.setAttribute('data-parameters-scrolling', '');
      window.clearTimeout(idle);
      idle = window.setTimeout(() => scroll.removeAttribute('data-parameters-scrolling'), 600);
    };
    scroll.addEventListener('scroll', show, { passive: true });
    return () => { scroll.removeEventListener('scroll', show); window.clearTimeout(idle); scroll.removeAttribute('data-parameters-scrolling'); };
  }, []);
  function change(patch) {
    if (edit.current.pending != null) return;
    const nextPatch = { ...edit.current.patch, ...patch };
    if (!Object.keys(edit.current.patch).length) edit.current.revision = parameters?.revision;
    for (const field of Object.keys(nextPatch)) {
      const baseline = field === 'inputModalities' ? option?.inputModalities || (option?.supportsImageInput ? ['text', 'image'] : ['text'])
        : field === 'supportsImageInput' ? option?.supportsImageInput ?? option?.inputModalities?.includes('image') ?? false : option?.[field];
      if (JSON.stringify(nextPatch[field]) === JSON.stringify(baseline)) delete nextPatch[field];
    }
    edit.current.patch = nextPatch;
    edit.current.generation += 1;
    edit.current.error = null;
    if (Object.keys(nextPatch).length) drafts.set(key, edit.current); else drafts.delete(key);
    setFailure(null); refresh(value => value + 1);
  }
  function cancel(proceed = back) {
    if (edit.current.pending != null) return;
    edit.current.patch = {}; edit.current.error = null;
    drafts.delete(key);
    setFailure(null); refresh(value => value + 1);
    proceed();
  }
  function discardAndLeave() {
    const action = pendingLeave.current;
    pendingLeave.current = null; leaving.current = false; setConfirmLeave(false);
    cancel(action ?? back);
  }
  if (!option) return null;
  const error = edit.current.error;
  return <>
    <div ref={fieldsRef} className="model-menu-parameters" data-model-parameters-fields="">
      <header className="model-menu-parameters-heading">
        <Button ref={backButton} variant="ghost" aria-label={tUi('返回')} onClick={back}><IconChevronLeftOutlineRegular size={16} /></Button>
        <span>{tUi('参数')}</span>
      </header>
      <FailureAlert failure={loadingError} onRetry={() => { void catalog.readSessionModelParameters(sessionId).then(value => { if (mounted.current) { setLoadedParameters(value); setLoadingError(null); } }, error => { if (mounted.current) setLoadingError(error); }); }} />
      <fieldset className="model-menu-draft" disabled={!parameters || Boolean(loadingError) || edit.current.pending != null}>
        <ModelParametersSection form={form} {...state} modelCapabilities={capabilities} picker menu showCapabilities={false} onChange={change} />
        <FailureAlert failure={error} />
        <footer className="model-menu-actions">
          <Button variant="outline" onClick={() => cancel()}>{tUi('取消')}</Button>
          <Button variant="primary" disabled={!Object.keys(edit.current.patch).length || state.parameterError} aria-busy={edit.current.pending != null} onClick={() => void save()}>{tUi('保存')}</Button>
        </footer>
      </fieldset>
    </div>
    <UnsavedChangesDialog open={confirmLeave} title={tUi('保存修改？')} description={tUi('离开前是否保存模型选择和参数修改？')}
      saving={edit.current.pending != null} saveDisabled={Boolean(state.parameterError)} error={error?.message || (state.parameterError ? tUi('模型参数超出有效范围。') : '')}
      onCancel={() => { pendingLeave.current = null; leaving.current = false; setConfirmLeave(false); window.requestAnimationFrame(() => fieldsRef.current?.querySelector('input:not([disabled])')?.focus()); }}
      onDiscard={discardAndLeave} onSave={() => void save(pendingLeave.current)} />
    {failure && <Toast text={failure.message} icon={<IconWarningOutlineRegular />} onDone={() => setFailure(null)} />}
  </>;
}
