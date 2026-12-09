import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { useProductTranslation } from '../../../app/i18n/ProductLocaleContext.jsx';
import { CaretDown, CaretUp, MagnifyingGlass, X } from '../../../ui/icons/interfaceIcons.jsx';
import { useEditorPresentation } from '../../../ui/ui/EditorPresentationContext.jsx';
import '../styles/setting-body-search.css';

const setMatches = StateEffect.define();
const matchField = StateField.define({
  create: () => ({ all: Decoration.none, current: Decoration.none }),
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setMatches)) return effect.value;
    }
    if (!transaction.docChanged) return value;
    return { all: value.all.map(transaction.changes), current: value.current.map(transaction.changes) };
  },
  provide: field => [
    EditorView.decorations.from(field, value => value.all),
    EditorView.decorations.from(field, value => value.current),
  ],
});
const matchMark = Decoration.mark({ class: 'setting-body-match' });
const currentMark = Decoration.mark({ class: 'setting-body-current-match' });
const noMatches = { matches: [], all: Decoration.none };

export function SettingBodySearch({ directorySearch, content, editor, enabled, children }) {
  const tUi = useProductTranslation();
  const { compact } = useEditorPresentation();
  const id = useId();
  const [localSearch, setLocalSearch] = useState(null);
  // Typing in the directory starts a new search without remounting the toolbar or editor.
  const override = localSearch?.directorySearch === directorySearch ? localSearch : null;
  const query = override?.query ?? directorySearch?.query.trim() ?? '';
  const open = override?.open ?? Boolean(query);
  const active = override?.active ?? 0;
  const input = useRef(null), trigger = useRef(null), focusTarget = useRef(null);
  const pendingScroll = useRef(false), previousTerm = useRef('');
  const expanded = enabled && open;
  const term = expanded ? query.trim() : '';
  const searchableContent = term ? content : '';
  // Edits and query changes can move matches. Jumping between matches reuses the same scan and marks.
  const { matches, all } = useMemo(() => {
    if (!term) return noMatches;
    const literal = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = Array.from(searchableContent.replace(/\r\n?/g, '\n').matchAll(new RegExp(literal, 'giu')), match => ({
      from: match.index, to: match.index + match[0].length,
    }));
    return { matches, all: Decoration.set(matches.map(({ from, to }) => matchMark.range(from, to))) };
  }, [searchableContent, term]);
  const index = Math.min(active, Math.max(0, matches.length - 1));
  const current = matches[index];

  useEffect(() => {
    if (!editor?.dom.isConnected) return;
    const shouldScroll = pendingScroll.current || previousTerm.current !== term;
    pendingScroll.current = false;
    previousTerm.current = term;
    const installed = editor.state.field(matchField, false);
    if (!current && (!installed || installed.all === all && installed.current === Decoration.none)) return;
    const effects = [setMatches.of({ all, current: current ? Decoration.set([currentMark.range(current.from, current.to)]) : Decoration.none })];
    if (!installed) effects.unshift(StateEffect.appendConfig.of(matchField));
    if (shouldScroll && current) effects.push(EditorView.scrollIntoView(current.from, { y: 'center' }));
    editor.dispatch({ effects });
  }, [editor, all, current, term]);

  useLayoutEffect(() => {
    const target = focusTarget.current;
    focusTarget.current = null;
    if (target === 'input') input.current?.focus();
    if (target === 'trigger') trigger.current?.focus();
  }, [expanded]);

  function move(step) {
    if (!current) return;
    const next = (index + step + matches.length) % matches.length;
    if (next === index) {
      if (editor?.dom.isConnected) editor.dispatch({ effects: EditorView.scrollIntoView(current.from, { y: 'center' }) });
      return;
    }
    pendingScroll.current = true;
    setLocalSearch({ directorySearch, ...override, active: next });
  }
  function toggle() {
    focusTarget.current = open ? 'trigger' : 'input';
    setLocalSearch({ directorySearch, ...override, open: !open });
  }

  const searchName = tUi('查找正文');
  const findButton = enabled && <Button ref={trigger} type="button" data-dsh-control variant="ghost" size="sm"
    className="setting-body-search-trigger" aria-label={searchName} title={searchName} aria-expanded={expanded}
    aria-controls={expanded ? id : undefined} icon={<MagnifyingGlass size={16} />} onClick={toggle} />;
  return <div className={`setting-body-search-toolbar${compact ? ' is-compact' : ''}`}>
    <div className="setting-body-search-normal" hidden={expanded}>{children(findButton)}</div>
    {expanded && <div id={id} className="setting-body-search" role="search" aria-label={searchName} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); toggle(); }
    }}>
      <Input ref={input} className="setting-body-search-input" data-dsh-control type="text" aria-label={searchName}
        placeholder={searchName} icon={<MagnifyingGlass size={16} />} value={query} onChange={event => {
          setLocalSearch({ directorySearch, open: true, query: event.target.value, active: 0 });
        }} onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          move(event.shiftKey ? -1 : 1);
        }} />
      <output className="setting-body-search-count">{current ? `${index + 1} / ${matches.length}` : term ? tUi('0 处匹配') : ''}</output>
      <div className="setting-body-search-actions">
        <Button type="button" data-dsh-control size="sm" variant="ghost" title={tUi('上一处')} aria-label={tUi('上一处')}
          disabled={!current} icon={<CaretUp size={17} />} onClick={() => move(-1)} />
        <Button type="button" data-dsh-control size="sm" variant="ghost" title={tUi('下一处')} aria-label={tUi('下一处')}
          disabled={!current} icon={<CaretDown size={17} />} onClick={() => move(1)} />
        <Button type="button" data-dsh-control size="sm" variant="ghost" title={tUi('关闭查找')} aria-label={tUi('关闭查找')}
          icon={<X size={16} />} onClick={toggle} />
      </div>
    </div>}
  </div>;
}
