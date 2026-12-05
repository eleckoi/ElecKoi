import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { useProductTranslation } from '../../../app/i18n/ProductLocaleContext.jsx';
import { MobileBackIcon } from '../../../mobile/MobileIcons.jsx';
import { CaretLeft } from '../../../ui/icons/interfaceIcons.jsx';
import { useEditorPresentation } from '../../../ui/ui/EditorPresentationContext.jsx';

export function ImmersiveMarkdownEditor({ label, onClose, actions, fullWidth = false, panelId, activeTabId, children }) {
  const tUi = useProductTranslation();
  const { compact, registerBackHandler } = useEditorPresentation();
  const titleId = useId();
  const dialogRef = useRef(null);

  useEffect(() => {
    const trigger = document.activeElement;
    const root = document.documentElement;
    root.classList.add('immersive-editor-open');
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      root.classList.remove('immersive-editor-open');
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const closeOnEscape = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    const releaseBack = compact ? registerBackHandler?.(() => { onClose(); return true; }) : undefined;
    return () => {
      releaseBack?.();
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [compact, onClose, registerBackHandler]);

  return createPortal(
    <section ref={dialogRef} tabIndex={-1} className={`immersive-markdown-editor${compact ? ' is-compact' : ''}${fullWidth ? ' is-full-width' : ''}`}
      role="dialog" aria-modal="true" aria-label={compact ? label : undefined} aria-labelledby={compact ? undefined : titleId} data-mobile-back-owner="immersive-editor">
      <header className={`immersive-markdown-header${!compact && actions ? ' has-actions' : ''}`}>
        {compact ? <Button data-dsh-control variant="ghost" type="button" className="immersive-markdown-exit"
          aria-label={tUi('返回')} icon={<MobileBackIcon />} onClick={onClose} /> : <>
          <Button data-dsh-control variant="ghost" type="button" className="immersive-markdown-exit" onClick={onClose}
            icon={<CaretLeft size={15} aria-hidden="true" />} aria-label={tUi('退出沉浸')} aria-keyshortcuts="Escape">
            <span>{tUi('退出沉浸')}</span><kbd aria-hidden="true">Esc</kbd>
          </Button>
          <strong id={titleId}>{label}</strong>
          {actions && <div className="immersive-markdown-actions">{actions}</div>}
        </>}
      </header>
      <div className="immersive-markdown-body" id={panelId} role={activeTabId ? 'tabpanel' : undefined} aria-labelledby={activeTabId}>{children}</div>
    </section>,
    document.querySelector('.qq-character-editor-window-shell') || document.body,
  );
}
