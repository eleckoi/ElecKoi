import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { AvatarCropModal } from '../../src/ui/ui/AvatarCropModal.jsx';
import { AvatarManagerEditor } from '../../src/ui/ui/AvatarSlotsEditor.jsx';
import { SidebarCharacterArtwork } from '../../src/ui/ui/SidebarCharacterArtwork.jsx';
import { CharacterBasicInfoPanel } from '../../src/modules/persona/components/CharacterBasicInfoPanel.jsx';
import { CharacterCard } from '../../src/modules/persona/components/CharacterCard.jsx';
import { characterCover } from '../../src/utils/characterDisplay.js';
import { resolveChatAvatar } from '../../src/modules/appearance/preferences/chatDisplay.js';
import { MessageBubble } from '../../src/ui/messages/MessageBubble.jsx';
import { OfficialMarkdownProvider } from '../../src/ui/messages/OfficialMarkdown.jsx';
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives';
import { installBrowserIconSprite } from '../helpers/browserIconSprite.js';
import '../../src/app/windows/styles/index.css';
import '../../src/mobile/mobile.css';
import '../../src/mobile/mobile-settings.css';

installBrowserIconSprite();
const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 800;
const paint = canvas.getContext('2d');
paint.fillStyle = '#667788'; paint.fillRect(0, 0, 600, 800);
paint.fillStyle = '#cc8855'; paint.fillRect(0, 0, 300, 400);
paint.fillStyle = '#55aa88'; paint.fillRect(300, 400, 300, 400);
const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0));
const file = new File([bytes], 'synthetic-crop.png', { type: 'image/png' });
const root = createRoot(document.getElementById('root'));
window.renderCrop = (portrait = true) => {
  window.savedCrop = null;
  flushSync(() => root.render(<AvatarCropModal key={String(portrait)} file={file} title="裁剪合成图片"
    cropWidth={portrait ? 210 : 250} cropHeight={portrait ? 280 : 250} cropRadius="8px" outputShape="square" outputWidth={420}
    onCancel={() => {}} onSave={async saved => {
      const image = await createImageBitmap(saved);
      window.savedCrop = { width: image.width, height: image.height, type: saved.type, size: saved.size };
      image.close();
    }} />));
};

const character = { id: 'synthetic-character', name: '合成角色', persona: {} };
function CoverEditor() {
  const [draft, setDraft] = useState(character);
  return <CharacterBasicInfoPanel character={draft} dirty={draft !== character}
    onChange={patch => setDraft(current => ({ ...current, ...patch }))}
    onSave={() => { window.savedGif = draft.persona.assistant_cover; }} />;
}

window.uploadGif = (base64, manager = false) => {
  flushSync(() => root.render(manager
    ? <AvatarManagerEditor name="合成用户" onChange={value => { window.savedAvatars = value; }} />
    : <CoverEditor />));
  const input = document.querySelector(manager ? '.avatar-manager-file-input' : '.character-basic-cover-upload input[type=file]');
  const transfer = new DataTransfer();
  transfer.items.add(new File([Uint8Array.from(atob(base64), character => character.charCodeAt(0))],
    'synthetic-animation.gif', { type: 'image/gif' }));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

window.renderSavedGif = () => {
  const card = { ...character, persona: { assistant_cover: window.savedGif } };
  flushSync(() => root.render(<div style={{ display: 'grid', gridTemplateColumns: '180px 110px 1fr', alignItems: 'start' }}>
    <CharacterCard character={card} onClick={() => {}} />
    <SidebarCharacterArtwork mode="cover" name={card.name} cover={characterCover(card)} />
    <OfficialMarkdownProvider component={MarkdownText}>
      <MessageBubble message={{ id: 'synthetic-reply', role: 'assistant', content: '合成回复' }}
        avatar={resolveChatAvatar(card.persona, 'assistant', 'portrait')} name={card.name} />
    </OfficialMarkdownProvider>
  </div>));
};
