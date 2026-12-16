import { forwardRef, useImperativeHandle, useState } from 'react';
import { Monitor, QrCode } from '@phosphor-icons/react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { MobileDialog } from './MobileChrome.jsx';
import { useProductTranslation } from '../app/i18n/ProductLocaleContext.jsx';

export function MobileComputerAction({ connected, onClick }) {
  const t = useProductTranslation();
  return <button type="button" className="rail-nav-button is-plugin-icon mobile-computer-action"
    onClick={onClick} aria-label={t('远程连接')} aria-haspopup="dialog">
    <span className="rail-icon-layer base" aria-hidden="true"><Monitor size={24} /></span>
    <span className="rail-navigation-label">{t('远程连接')}</span>
    {connected && <span className="mobile-computer-status">{t('已连接')}</span>}
  </button>;
}

// One dialog for the toolbar and drawer. Scanner changes stay local to the
// dialog and do not invalidate the conversation or its scroll position.
export const MobileComputerDialog = forwardRef(function MobileComputerDialog({ connected, connect }, ref) {
  const t = useProductTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useImperativeHandle(ref, () => ({ open() { setError(''); setOpen(true); } }), []);
  if (!open) return null;
  const close = () => setOpen(false);

  async function activate() {
    if (connected) {
      location.replace('/_eleckoi/back-to-local?disconnect');
      return;
    }
    if (busy) return;
    setBusy(true);
    setError('');
    const phone = window.ElecKoiPlatform.computer;
    let opened = false, returned = false;
    try {
      const invitation = await phone.scan();
      if (!invitation) return;
      const { active } = await connect(invitation);
      opened = true;
      await phone.open(active);
      returned = true;
    } catch {
      setError(t('连接失败，请在同一局域网内重新扫描电脑上的二维码。'));
    } finally {
      if (opened) {
        try { await connect(''); if (returned) close(); }
        catch { setError(t('连接未正常关闭，请在电脑上关闭远程连接。')); }
      }
      setBusy(false);
    }
  }

  return <MobileDialog title={t('远程连接')} busy={busy} onClose={close}
    footer={<div className="product-dialog-actions">
      <Button variant="outline" disabled={busy} onClick={close}>{t('取消')}</Button>
      <Button variant="primary" disabled={busy} onClick={activate}>
        {!connected && <QrCode size={18} aria-hidden="true" />}
        {connected ? t('断开并返回本机') : busy ? t('连接中…') : t('扫码连接电脑')}
      </Button>
    </div>}>
    <div className="mobile-computer-details">
      <span aria-hidden="true"><Monitor size={26} /></span>
      <div>
        <strong>{connected ? t('已连接电脑') : t('连接电脑')}</strong>
        <p>{connected ? t('正在使用电脑上的角色和消息。断开后将返回手机本地。')
          : t('在电脑的「设置 → 远程连接」中生成二维码，然后用这台手机扫码。')}</p>
      </div>
    </div>
    {error && <p className="product-dialog-error" role="alert">{error}</p>}
  </MobileDialog>;
});
