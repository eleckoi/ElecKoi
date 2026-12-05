import { useState } from 'react';
import { useProductTranslation } from '../../../app/i18n/ProductLocaleContext.jsx';
import { EditorTextInput } from '../../../ui/ui/EditorTextInput.jsx';
import { MarkdownTextareaField } from './MarkdownTextareaField.jsx';

export function EditorWritingBoard({ label, value, onChange, placeholder, code = true, wrap, immersiveWrap, className = '', status, readOnly = false, mode, disabled = false, showHeading = true, headingAction }) {
  const tUi = useProductTranslation(), [host, setHost] = useState(null);
  return <section className={`rs-writing ${className}`} aria-label={tUi('{value0}输入区', { value0: label })}>
    {showHeading && <header className="rs-writing-heading"><span>{label}</span>{mode && <span className="rs-writing-mode">{mode}</span>}{headingAction}</header>}
    {readOnly ? <EditorTextInput label={label} value={value} placeholder={placeholder} readOnly code={code} wrap={wrap} /> : <MarkdownTextareaField label={label} value={value} onChange={onChange} placeholder={placeholder} code={code} wrap={wrap} immersiveWrap={immersiveWrap} preview={false} disabled={disabled} immersiveHost={host} />}
    <footer className="rs-writing-footer"><span>{status || tUi('{value0} 字符', { value0: value.length })}</span><div className="setting-footer-tools">{status && <span>{tUi('{value0} 字符', { value0: value.length })}</span>}{!readOnly && <div className="setting-immersive-host" ref={setHost} />}</div></footer>
  </section>;
}
