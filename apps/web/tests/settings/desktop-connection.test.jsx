// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SettingsPanel } from '../../src/modules/settings/components/SettingsPanel.jsx';

it('labels Windows networks in Chinese, preserves the selected IP and only mounts QR settings while sharing', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const addresses = [
    { name: 'vEthernet (Default Switch)', address: '172.18.128.1' },
    { name: 'WLAN', address: '10.200.112.81' },
    { name: 'vEthernet (WSL)', address: '172.25.16.1' },
    { name: 'Ethernet 2', address: '192.168.1.23' },
  ];
  const connect = vi.fn(async ip => ({ addresses, active: ip ? `https://${ip}:60284` : '' }));
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  try {
    await act(async () => root.render(<SettingsPanel activePage="dsh:remote-connection"
      settingsSections={[{ id: 'remote-connection', label: '远程连接' }]} localConnection={connect}
      renderSettingsSection={() => <div>二维码登录</div>}
      renderLayout={({ sidePanel, mainPanel }) => <>{sidePanel}{mainPanel}</>} />));
    const select = element.querySelector('select');
    expect(select.options[1].text).toBe('无线网络 · 10.200.112.81');
    expect(select.options[2].text).toBe('有线网络 2 · 192.168.1.23');
    expect(select.querySelector('optgroup').children).toHaveLength(2);
    expect(select.textContent).not.toMatch(/vEthernet|WSL|WLAN/);
    expect(element.textContent).not.toContain('二维码登录');
    select.value = '10.200.112.81';
    await act(async () => element.querySelector('form button').click());
    expect(connect).toHaveBeenLastCalledWith('10.200.112.81');
    expect(element.textContent).toContain('二维码登录');
    await act(async () => element.querySelector('.desktop-connection header button').click());
    expect(connect).toHaveBeenLastCalledWith('');
    expect(element.textContent).not.toContain('二维码登录');
  } finally {
    await act(async () => root.unmount());
    element.remove();
    vi.unstubAllGlobals();
  }
});
