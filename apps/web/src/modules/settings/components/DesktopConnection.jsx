import { useEffect, useState } from "react";
import { Button } from "@deepseek-ai/dsh-client-ui-primitives";
import { useProductTranslation } from "../../../app/i18n/ProductLocaleContext.jsx";

// Translate system adapter labels only. The selected value is always the Host's original IP.
function networkOptions(addresses, t) {
  const networks = [], virtual = [];
  for (const { name, address } of addresses) {
    const wifi = /^(?:WLAN|Wi-Fi|Wireless Network Connection)( \d+)?$/i.exec(name);
    const ethernet = /^Ethernet( \d+)?$/i.exec(name);
    const adapter = /^vEthernet \((.+)\)$/i.exec(name);
    let label = name;
    if (wifi) label = t("无线网络") + (wifi[1] || "");
    else if (ethernet) label = t("有线网络") + (ethernet[1] || "");
    else if (adapter) {
      const system = adapter[1];
      if (system === "Default Switch") label = t("默认虚拟交换机");
      else if (system === "WSL" || system === "WSL (Hyper-V firewall)") label = t("虚拟子系统");
      else label = system;
    }
    const group = adapter ? virtual : networks;
    group.push(<option key={name + "/" + address} value={address}>{label} · {address}</option>);
  }
  return <>
    {networks}
    {virtual.length > 0 && <optgroup label={t("虚拟网络（手机连接通常不用选）")}>{virtual}</optgroup>}
  </>;
}

export function DesktopConnection({ connect, children }) {
  const t = useProductTranslation();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    connect().then(value => { if (live) setState(value); }, () => { if (live) setError(true); });
    return () => { live = false; };
  }, [connect]);
  async function change(address) {
    setBusy(true);
    setError(false);
    try { setState(await connect(address)); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <div className="desktop-connection-page">
    <header className="app-settings-heading"><h1>{t("远程连接")}</h1></header>
    <section className="desktop-connection" aria-busy={busy}>
      <header>
        <h2>{state?.active ? t("局域网连接已开启") : t("连接安卓手机")}</h2>
        {state?.active && <Button variant="outline" size="sm" disabled={busy} onClick={() => change("")}>{t("关闭远程连接")}</Button>}
      </header>
      {state?.active ? <>
        <p>{t("生成二维码后，在手机侧边栏打开「远程连接」，点「扫码连接电脑」。扫码后可查看和修改电脑上的数据，请勿分享二维码。")}</p>
        <p>{t("本机地址")} <code>{new URL(state.active).host}</code></p>
      </> : <>
        <p>{t("手机和电脑需连接同一个可信网络。电脑连无线网或手机热点时选「无线网络」，插网线时选「有线网络」。退出电脑应用后自动关闭。")}</p>
        {state && !state.addresses.length && <p role="status">{t("没有可用的局域网地址，请连接网络后重启应用。")}</p>}
        {!!state?.addresses.length && <form onSubmit={event => {
          event.preventDefault();
          const ip = new FormData(event.currentTarget).get("address");
          if (ip && !busy) change(ip);
        }}>
          <select name="address" required aria-label={t("局域网地址")} disabled={busy}
            defaultValue={state.addresses.length === 1 ? state.addresses[0].address : ""}>
            <option value="" disabled>{t("选择电脑正在使用的网络")}</option>
            {networkOptions(state.addresses, t)}
          </select>
          <Button type="submit" size="sm" variant="primary" disabled={busy}>{t("开启远程连接")}</Button>
        </form>}
      </>}
      {error && <div role="alert">
        {t("请检查网络连接后重试。")}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => change()}>{t("刷新")}</Button>
      </div>}
    </section>
    {state?.active && children}
  </div>;
}
