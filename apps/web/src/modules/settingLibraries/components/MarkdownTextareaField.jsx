import { useProductTranslation } from "../../../app/i18n/ProductLocaleContext.jsx";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives';
import { OfficialMarkdown } from "../../../ui/messages/OfficialMarkdown.jsx";
import { CornersOut } from "../../../ui/icons/interfaceIcons.jsx";
import { EditorTextInput } from '../../../ui/ui/EditorTextInput.jsx';
import { useEditorPresentation } from '../../../ui/ui/EditorPresentationContext.jsx';
import { ImmersiveMarkdownEditor } from './ImmersiveMarkdownEditor.jsx';

export function MarkdownTextareaField({ label, value, placeholder, onChange, onInlineViewChange, preview = true, labelAction = null, disabled = false, readOnly = false, code = false, wrap, immersiveWrap = wrap, textareaClassName = '', toolbarHost = null, immersiveHost = null, fullWidth = false }) {
  const tUi = useProductTranslation();
  const { compact } = useEditorPresentation();
  const inputId = useId();
  const editorRef = useRef(null);
  const immersiveSelection = useRef(null);
  const [immersive, setImmersive] = useState(false);
  const [mode, setMode] = useState("edit");
  const [softWrap, setSoftWrap] = useState(immersiveWrap ?? !code);
  const closeImmersive = useCallback(() => setImmersive(false), []);
  const editorClassName = [code ? 'is-code' : '', textareaClassName].filter(Boolean).join(' ') || undefined;

  useEffect(() => {
    if (!immersive) return undefined;
    const focusFrame = requestAnimationFrame(() => {
      const editor = editorRef.current;
      if (!editor) return;
      if (compact) editor.setSelectionRange(editor.value.length, editor.value.length);
      else {
        const { anchor, head } = immersiveSelection.current ?? { anchor: 0, head: 0 };
        const length = editor.value.length;
        editor.setSelectionRange(Math.min(anchor, length), Math.min(head, length));
        editor.focus();
      }
    });
    return () => cancelAnimationFrame(focusFrame);
  }, [compact, immersive]);

  const hasPreview = preview && !compact;
  const panelId = hasPreview ? `${inputId}-immersive` : undefined;
  const actions = (hasPreview || code) && <>
    {hasPreview && <SegmentedTabs size="sm" className="immersive-markdown-tabs" label={tUi('编辑模式')} value={mode} onChange={setMode}
      items={[
        { value: 'edit', label: tUi('编辑'), id: `${panelId}-edit`, panelId },
        { value: 'preview', label: tUi('预览'), id: `${panelId}-preview`, panelId },
      ]} />}
    {code && mode === 'edit' && <Button data-dsh-control size="sm" variant="ghost" className="immersive-markdown-wrap"
      aria-pressed={softWrap} onClick={() => setSoftWrap(current => !current)}>{tUi('自动换行')}</Button>}
  </>;

  const immersiveAction = <button type="button" disabled={disabled || readOnly} onClick={() => {
    immersiveSelection.current = editorRef.current?.getSelection();
    setSoftWrap(immersiveWrap ?? !code);
    setMode('edit');
    setImmersive(true);
  }}><CornersOut size={14} />{tUi('沉浸编辑')}</button>;
  const fieldActions = <div className="setting-library-content-actions">
    {immersiveHost ? createPortal(immersiveAction, immersiveHost) : immersiveAction}{labelAction}
  </div>;
  return (
    <>
      <div className="setting-library-content-field">
        <div className="setting-library-content-heading">
          <label htmlFor={inputId} onClick={() => editorRef.current?.focus()}>{label}</label>
          {toolbarHost ? createPortal(fieldActions, toolbarHost) : fieldActions}
        </div>
        {!immersive && <EditorTextInput ref={editorRef} id={inputId} label={label} className={editorClassName} value={value} placeholder={placeholder} disabled={disabled} readOnly={readOnly} code={code} wrap={wrap} onChange={onChange} onViewChange={onInlineViewChange} />}
      </div>
      {immersive && <ImmersiveMarkdownEditor label={label} onClose={closeImmersive} actions={actions} fullWidth={fullWidth || code}
        panelId={panelId} activeTabId={hasPreview ? `${panelId}-${mode}` : undefined}>
        {hasPreview && mode === 'preview' ? <article className="immersive-markdown-preview">
          {value.trim() ? <OfficialMarkdown content={value} /> : <p className="is-empty">{tUi('暂无内容')}</p>}
        </article> : <EditorTextInput ref={editorRef} label={label} className={editorClassName} value={value}
          placeholder={placeholder} disabled={disabled} readOnly={readOnly} code={code} wrap={compact ? wrap : softWrap} onChange={onChange} />}
      </ImmersiveMarkdownEditor>}
    </>
  );
}
