import { useProductTranslation } from "../../../app/i18n/ProductLocaleContext.jsx";
import { useState } from 'react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { Check, UserCircle } from '@phosphor-icons/react';
import { Avatar } from '../../../ui/ui/Avatar.jsx';
import { DshSearchField } from '../../../ui/ui/DshSearchField.jsx';
import { characterAvatar, characterGroup, characterName } from '../../../utils/characterDisplay.js';
import { FailureAlert } from '../../../ui/ui/FailureAlert.jsx';
import '../styles/creator-studio-simple.css';

export function CreatorStudioCharacterDialog({ collection, selectedId, busy, error, onSelect, onClose }) {
  const tUi = useProductTranslation();
  const [query, setQuery] = useState(''), [group, setGroup] = useState('');
  const items = collection.items.filter(item => (!group || characterGroup(item) === group) && characterName(item, tUi).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <Modal open title={tUi("选择角色")} closeLabel={tUi("关闭")} onClose={() => !busy && onClose()} className="creator-simple-character-dialog">
    <DshSearchField value={query} onValueChange={setQuery} placeholder={tUi("搜索角色…")} ariaLabel={tUi("搜索角色")} />
    {!!collection.groups.length && <div className="creator-simple-character-groups">{['', ...collection.groups].map(id => <button type="button" key={id} aria-pressed={group === id} onClick={() => setGroup(id)}>{id || tUi("全部角色")}</button>)}</div>}
    <FailureAlert failure={error} className="creator-simple-error" />
    <div className="creator-simple-character-list">
      <button type="button" disabled={busy} aria-pressed={!selectedId} onClick={() => onSelect('')}><UserCircle size={36} /><span>{tUi("不选择角色")}</span>{!selectedId && <Check size={18} />}</button>
      {items.map(item => <button type="button" key={item.id} disabled={busy} aria-label={tUi("选择角色 {value0}", {value0: characterName(item, tUi)})} aria-pressed={selectedId === item.id} onClick={() => onSelect(item.id)}>
        <Avatar as="span" src={characterAvatar(item)} name={characterName(item, tUi)} /><span>{characterName(item, tUi)}</span>{selectedId === item.id && <Check size={18} />}
      </button>)}
    </div>
  </Modal>;
}
