import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useProductTranslation } from '../../../app/i18n/ProductLocaleContext.jsx';
import { FailureAlert } from '../../../ui/ui/FailureAlert.jsx';
import '../../../ui/styles/product-dialogs.css';
import '../styles/creator-studio-delete-dialog.css';

export function CreatorStudioDeleteMessagesDialog({ model, sessionId, busy, onClose }) {
  const tUi = useProductTranslation();
  const group = useId();
  const pending = useRef(false);
  const [messages, setMessages] = useState(null);
  const [selectedMessage, setSelectedMessage] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState(null);

  useEffect(() => {
    let active = true;
    async function loadMessages() {
      try {
        const history = await model.messages();
        if (active) setMessages([...history].reverse());
      } catch (error) {
        if (active) setFailure(error);
      }
    }
    void loadMessages();
    return () => { active = false; };
  }, [model]);

  // The native group tracks checked radios. Changing the selection only updates
  // the confirmation target, so the history rows are built once per read.
  const options = useMemo(() => messages?.map((message, index) => (
    <label key={message.eventSeq}>
      <input type="radio" name={group} value={index} />
      <span>{message.text}</span>
    </label>
  )), [messages, group]);

  function close() {
    if (!pending.current) onClose();
  }

  async function removeMessages() {
    if (!selectedMessage || pending.current || busy) return;
    if (model.getSnapshot().active?.sessionId !== sessionId) {
      onClose();
      return;
    }
    pending.current = true;
    setDeleting(true);
    setFailure(null);
    try {
      await model.deleteMessagesFrom(selectedMessage.eventSeq, selectedMessage.role);
      onClose();
    } catch (error) {
      setFailure(error);
    } finally {
      pending.current = false;
      setDeleting(false);
    }
  }

  const scope = tUi('将删除所选消息，以及比它更新的内容。');
  return <Modal open title={tUi('删除消息')} closeLabel={tUi('关闭')} onClose={close} description={scope}
    className="product-dialog creator-studio-delete-dialog" contentClassName="creator-studio-delete-content"
    footer={<div className="product-dialog-actions">
      <Button type="button" variant="outline" data-modal-autofocus disabled={deleting} onClick={close}>{tUi('取消')}</Button>
      <Button type="button" variant="primary" disabled={!selectedMessage || deleting || busy} onClick={removeMessages}>
        {deleting ? tUi('删除中…') : tUi('删除')}
      </Button>
    </div>}>
    <FailureAlert failure={failure} />
    {messages?.length ? <div className="creator-studio-delete-list">
      <fieldset disabled={deleting || busy} aria-label={scope}
        onChange={event => setSelectedMessage(messages[Number(event.target.value)])}>{options}</fieldset>
    </div>
      : messages ? <p role="status">{tUi('当前聊天没有消息。')}</p>
      : !failure && <p role="status">{tUi('正在加载…')}</p>}
  </Modal>;
}
