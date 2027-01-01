import { localizeUiCopy } from "../app/i18n/productCopy.js";
import { useProductTranslation } from "../app/i18n/ProductLocaleContext.jsx";
import { MobileSaveFeedback } from './MobileSaveFeedback.jsx';
import { useEffect, useRef, useState } from 'react';
import { useMainPageView } from '../app/windows/MainPageContext.jsx';
import { ArrowsOutLineVertical, BatteryFull, Bell, Browsers, ChartBar, ChatCenteredText, ChatCircleDots, Check, Clock, Cpu, DownloadSimple, Image, Info, ListNumbers, Microphone, Palette, Shield, SlidersHorizontal, Stack, Tabs, TextT, UserCircle } from '../ui/icons/interfaceIcons.jsx';
import { Avatar } from '../ui/ui/Avatar.jsx';
import { TunerSliderRow } from '../ui/ui/TunerSliderRow.jsx';
import { UnsavedChangesDialog } from '../ui/ui/UnsavedChangesDialog.jsx';
import { ChatDisplayPreview, UserProfileSettings } from '../modules/settings/components/SettingsPanel.jsx';
import { LanguageSettings, RoleplayStyleControls } from '../modules/settings/components/ChatDisplaySettings.jsx';
import { AboutSettings } from '../modules/settings/components/AboutSettings.jsx';
import { chatDisplaySettings, chatDisplayTuners, chatLayouts, avatarShapes, textColorOptions, richMessageFloorTuner, richMessageLimitDescription } from '../modules/settings/model/chatDisplaySettings.js';
import { MobileHeader, useMobileBack, useMobileScroll } from './MobileChrome.jsx';
import { FailureAlert } from '../ui/ui/FailureAlert.jsx';
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes';
import { DesktopError } from '@shared/foundation/DesktopError';
import { resolveFailure } from '../utils/failureText.js';
import { MobileChevronRightIcon } from './MobileIcons.jsx';
import './mobile-settings.css';

function SettingsGroup({ title, children }) {
  return <section className="mobile-settings-group">{title && <h2>{title}</h2>}<div className="mobile-settings-card">{children}</div></section>;
}

function SettingsRow({ icon: Icon, label, value, onClick }) {
  const Row = onClick ? 'button' : 'div';
  return <Row type={onClick ? 'button' : undefined} className="mobile-settings-row" onClick={onClick}>
    {Icon && <Icon size={21} />}<span className="mobile-settings-label">{label}</span>
    {value != null && <span className="mobile-settings-value">{value}</span>}{onClick && <MobileChevronRightIcon size={18} />}
  </Row>;
}

function SettingsSwitch({ icon: Icon, label, checked, onChange, disabled = false }) {
  return <button type="button" className={`mobile-settings-switch${Icon ? ' mobile-settings-switch-row' : ''}`} role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}>
    {Icon && <Icon size={21} aria-hidden="true" />}<span>{label}</span><i aria-hidden="true" />
  </button>;
}

function SettingsChoices({ label, options, value, onChange }) {
  return <div className="mobile-settings-choices" role="radiogroup" aria-label={label}>
    {options.map(option => <button key={option.id} type="button" role="radio" disabled={option.disabled} aria-checked={value === option.id} onClick={() => onChange(option.id)}>
      {option.shape && <i className={`mobile-settings-avatar-shape ${option.id}`} />}
      <span>{option.label}</span><Check size={19} aria-hidden="true" />
    </button>)}
  </div>;
}

function ProfileEditor({ owner, onBack }) {
  const tUi = useProductTranslation();
  const view = useMainPageView();
  const [pending, setPending] = useState(null);
  const current = useRef();
  const dirty = owner.dirty;
  current.current = { owner, dirty };
  function navigate(action) {
    if (current.current.owner.saving) return;
    if (current.current.dirty) setPending(() => action);
    else action();
  }
  useEffect(() => {
    view.guardRef.current = navigate;
    return () => { if (view.guardRef.current === navigate) view.guardRef.current = null; };
  }, [view.guardRef]);
  useMobileBack(() => { navigate(onBack); return true; });
  return <>
    <MobileHeader title={tUi("编辑资料")} back={() => navigate(onBack)}>
      <MobileSaveFeedback error={owner.message === "saved" ? '' : owner.message} notice={owner.message === "saved" ? 'saved' : ''} onNotify={view.chat.notify} successMessage={tUi("用户资料已保存")} />
      <button className="mobile-profile-save" type="button" disabled={!dirty || owner.saving} onClick={() => owner.onSave()}>{tUi("保存")}</button>
    </MobileHeader>
    <div className="mobile-settings-scroll mobile-profile-editor">
      <button type="button" className="mobile-profile-avatar" aria-label={tUi("管理头像")} disabled={owner.saving} onClick={owner.onManageAvatars}>
        <Avatar src={owner.profile.avatars.circle} name={owner.profile.name || tUi("你")} />
      </button>
      <div className="mobile-settings-card mobile-settings-field"><label><span>{tUi("名字")}</span><input aria-label={tUi("名字")} disabled={owner.saving} value={owner.profile.name} onChange={event => owner.onChange({ name: event.target.value })} /></label></div>
      {view.renderSettingsSection?.({ id: 'account' })}
    </div>
    <UnsavedChangesDialog open={Boolean(pending)} title={tUi("保存用户资料？")} description={tUi("用户资料尚未保存。")} saving={owner.saving} error={owner.message === "saved" ? '' : owner.message}
      onCancel={() => setPending(null)} onDiscard={() => { const action = pending; setPending(null); action?.(); }}
      onSave={async () => { if (await owner.onSave()) { const action = pending; setPending(null); action?.(); } }} />
  </>;
}

function ProfileAvatars({ owner, children }) {
  const tUi = useProductTranslation();
  useMobileBack(() => { if (!owner.saving) owner.onBack(); return true; });
  return <><MobileHeader title={tUi("头像管理")} back={() => { if (!owner.saving) owner.onBack(); }} /><div className="mobile-settings-scroll mobile-profile-avatars">{children}</div></>;
}

const detailTitles = {
  'chat:layout': '对话布局', 'chat:avatar': '头像与名字', 'chat:text': '字号与字体',
  'chat:spacing': '间距与留白', 'chat:colors': '文本颜色', 'chat:bubble': 'Agent 气泡显示', 'chat:style': '酒馆风格',
  'chat:rich': '富消息',
};
/** 设置项已从设置列表消失时的失败（码给用户话，这里只写开发者诊断）。 */
const UNAVAILABLE_SETTING_FAILURE = new DesktopError(
  ELECKOI_FAILURE_CODES.statePrecondition,
  '设置项已不可用：该设置分区已从设置列表移除。',
  { what: '返回设置列表' },
);

const themeChoices = [{ id: 'light', label: '浅色' }, { id: 'dark', label: '深色' }];
const artworkChoices = [{ id: 'cover', label: '封面立绘' }, { id: 'avatar', label: '头像' }];

const systemPermissionRows = [
  { id: 'microphone', label: '麦克风权限', icon: Microphone },
  { id: 'notifications', label: '系统通知权限', icon: Bell },
  { id: 'overlay', label: '悬浮窗权限', icon: Browsers },
];

function SystemPermissionSettings({ platform }) {
  const tUi = useProductTranslation();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let version = 0;
    async function refresh() {
      const request = ++version;
      try {
        const next = await platform.status();
        if (active && request === version) {
          setStatus(next);
          setError('');
        }
      } catch (failure) {
        if (active && request === version) {
          setStatus(null);
          setError(resolveFailure(failure, { fallback: tUi("读取失败") }).text);
        }
      }
    }
    const visible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [platform, tUi]);

  async function openPermission(permission) {
    setError('');
    try { await platform.settings(permission); }
    catch (failure) { setError(resolveFailure(failure, { fallback: tUi("无法打开系统设置。") }).text); }
  }

  return <>
    <SettingsGroup>
      {systemPermissionRows.map(({ id, icon, label }) => <SettingsRow key={id} icon={icon} label={tUi(label)}
        value={typeof status?.[id] === 'boolean' ? tUi(status[id] ? "已授权" : "未授权") : undefined}
        onClick={() => openPermission(id)} />)}
    </SettingsGroup>
    {error && <p className="mobile-settings-error" role="alert">{error}</p>}
  </>;
}

function ReplyNotificationSettings({ platform }) {
  const tUi = useProductTranslation();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => platform.status().then(value => {
      if (active) { setStatus(value); setError(''); }
    }).catch(() => { if (active) setError(tUi("通知设置读取失败，请返回后重试。")); });
    refresh();
    window.addEventListener('focus', refresh);
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', visible); };
  }, [platform]);
  async function change(enabled) {
    if (saving) return;
    setSaving(true);
    try { setStatus(await platform.setEnabled(enabled)); setError(''); }
    catch { setError(tUi("通知设置保存失败，请重试。")); }
    finally { setSaving(false); }
  }
  return <>
    {status && <SettingsGroup>
      <SettingsSwitch label={tUi("回复完成通知")} checked={status.enabled} disabled={saving} onChange={change} />
      <SettingsRow icon={ChatCircleDots} label={tUi("系统通知权限")} value={status.allowed ? tUi("已开启") : tUi("未开启")} onClick={() => platform.settings()} />
    </SettingsGroup>}
    <p className="mobile-settings-note">{tUi("应用在后台时，回复完成会显示角色头像和回复内容。通知声音由系统设置控制。")}</p>
    {error && <p className="mobile-settings-error" role="alert">{error}</p>}
  </>;
}

function BackgroundRunPreferences({ platform }) {
  const tUi = useProductTranslation();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => platform.status().then(value => {
      if (active) { setStatus(value); setError(''); }
    }).catch(() => { if (active) setError(tUi("后台运行设置读取失败，请返回后重试。")); });
    refresh(); window.addEventListener('focus', refresh);
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', visible); };
  }, [platform]);
  async function change(enabled) {
    if (saving) return;
    setSaving(true);
    try { setStatus(await platform.setEnhanced(enabled)); setError(''); }
    catch { setError(tUi("后台运行设置保存失败，请重试。")); }
    finally { setSaving(false); }
  }
  return <>
    {status && <>
      <SettingsGroup title={tUi("省电设置")}>
        <SettingsRow icon={BatteryFull} label={tUi("电池优化豁免")} value={status.batteryExempt ? tUi("已豁免") : tUi("未豁免")} onClick={status.batteryExempt ? undefined : () => platform.settings('battery')} />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsSwitch label={tUi("悬浮窗保活")} checked={status.enhancedEnabled} disabled={saving} onChange={change} />
        <SettingsRow icon={SlidersHorizontal} label={tUi("悬浮窗权限")} value={status.overlayAllowed ? tUi("已授权") : tUi("未授权")} onClick={() => platform.settings('overlay')} />
      </SettingsGroup>
    </>}
    {error && <p className="mobile-settings-error" role="alert">{error}</p>}
  </>;
}

export function MobileSettingsPage() {
  const tUi = useProductTranslation();
  const view = useMainPageView();
  const { appearance, chat, settingsPage: page, setSettingsPage: open, settingsSections: sections = [] } = view;
  const settingsSections = sections.filter(section => section.id !== 'remote-connection');
  const model = chatDisplaySettings(appearance.chatDisplay, appearance.changeChatDisplay);
  const { preferences, layout, profile, defaults, updateProfile, updatePreferences } = model;
  const plugin = page.startsWith('dsh:') ? settingsSections.find(section => `dsh:${section.id}` === page) : null;
  const scroll = useMobileScroll(`settings:${page}`);
  const replyNotifications = window.ElecKoiPlatform?.replyNotifications;
  const backgroundRun = window.ElecKoiPlatform?.backgroundRun;
  const systemPermissions = window.ElecKoiPlatform?.systemPermissions;
  const exportDiagnostics = window.ElecKoiPlatform?.diagnostics?.export;
  const [diagnosticsExportFailed, setDiagnosticsExportFailed] = useState(false);
  async function exportRuntimeLogs() {
    setDiagnosticsExportFailed(false);
    try { await exportDiagnostics(); }
    catch (error) {
      console.error('Android runtime log export could not open:', error);
      setDiagnosticsExportFailed(true);
    }
  }
  function back() {
    if (page.startsWith('chat:')) open('chat');
    else if (page !== 'home') open('home');
    else if (!view.goBack()) view.selectPanel('messages');
    return true;
  }
  useMobileBack(back, page !== 'home');
  const tune = (key, label) => {
    const config = localizeUiCopy(chatDisplayTuners, tUi)[key];
    return <TunerSliderRow key={key} {...config} label={label || config.label} suffix={config.suffix || ''}
      value={profile[key]} defaultValue={defaults[key]} onChange={value => updateProfile({ [key]: value })} />;
  };
  const title = page === 'home' ? tUi("设置") : page === 'theme' ? tUi("主题风格") : page === 'artwork' ? tUi("列表角色图") : page === 'chat' ? tUi("聊天显示") : page === 'about' ? tUi("关于 ElecKoi") : page === 'notifications' ? tUi("回复完成通知") : page === 'background' ? tUi("后台运行") : page === 'permissions' ? tUi("系统权限") : plugin?.label || localizeUiCopy(detailTitles, tUi)[page] || tUi("设置");
  let content;
  if (page === 'home') {
    content = <>
      <SettingsGroup title={tUi("个性化")}>
        <SettingsRow icon={UserCircle} label={tUi("用户资料")} onClick={() => open('profile')} />
        <SettingsRow icon={Palette} label={tUi("主题风格")} value={localizeUiCopy(themeChoices, tUi).find(item => item.id === appearance.appearanceMode)?.label || (appearance.appearanceMode === 'system' ? tUi("跟随系统") : '')} onClick={() => open('theme')} />
        <SettingsRow icon={ChatCircleDots} label={tUi("聊天显示")} onClick={() => open('chat')} />
        <SettingsRow icon={Image} label={tUi("列表角色图")} value={localizeUiCopy(artworkChoices, tUi).find(item => item.id === appearance.sidebarCharacterArtwork)?.label} onClick={() => open('artwork')} />
        {view.renderLanguageSettings && <LanguageSettings renderLanguageSettings={view.renderLanguageSettings} />}
      </SettingsGroup>
      {(settingsSections.length > 0 || replyNotifications || backgroundRun || systemPermissions || exportDiagnostics) && <SettingsGroup title={tUi("应用")}>
        {settingsSections.map(section => <SettingsRow key={section.id} icon={section.id === 'auxiliary-model' ? Stack : SlidersHorizontal} label={section.label} onClick={() => open(`dsh:${section.id}`)} />)}
        {replyNotifications && <SettingsRow icon={ChatCircleDots} label={tUi("回复完成通知")} onClick={() => open('notifications')} />}
        {backgroundRun && <SettingsRow icon={Cpu} label={tUi("后台运行")} onClick={() => open('background')} />}
        {systemPermissions && <SettingsRow icon={Shield} label={tUi("系统权限")} onClick={() => open('permissions')} />}
        {exportDiagnostics && <SettingsRow icon={DownloadSimple} label={tUi("导出运行日志")} onClick={exportRuntimeLogs} />}
      </SettingsGroup>}
      {diagnosticsExportFailed && <p className="mobile-settings-error" role="alert">{tUi("导出失败。")}</p>}
      <SettingsGroup title={tUi("关于")}><SettingsRow icon={Info} label={tUi("关于 ElecKoi")} onClick={() => open('about')} /></SettingsGroup>
    </>;
  } else if (page === 'profile') {
    return <div className="mobile-settings-page"><UserProfileSettings persona={chat.persona} onUpdateUserProfile={chat.updateUserProfile} renderUserProfileEditor={view.renderUserProfileEditor}
      renderProfile={owner => <ProfileEditor owner={owner} onBack={back} />}
      renderAvatarManager={(owner, editor) => <ProfileAvatars owner={owner}>{editor}</ProfileAvatars>} /></div>;
  } else if (page === 'theme' || page === 'artwork') {
    content = <SettingsGroup><SettingsChoices label={title} options={page === 'theme' ? localizeUiCopy(themeChoices, tUi) : localizeUiCopy(artworkChoices, tUi)}
      value={page === 'theme' ? appearance.appearanceMode : appearance.sidebarCharacterArtwork}
      onChange={page === 'theme' ? appearance.changeAppearanceMode : appearance.changeSidebarCharacterArtwork} /></SettingsGroup>;
  } else if (page === 'chat') {
    content = <>
      <SettingsGroup>
        <SettingsRow icon={ChatCenteredText} label={tUi("对话布局")} value={localizeUiCopy(chatLayouts, tUi).find(item => item.id === layout)?.label} onClick={() => open('chat:layout')} />
        {layout === 'roleplay' && <SettingsRow icon={ChatCircleDots} label={tUi("酒馆风格")} value={model.roleplayStyle.bubbles_enabled ? tUi("有气泡") : tUi("无气泡")} onClick={() => open('chat:style')} />}
        {layout === 'agent' && <SettingsRow icon={ChatCircleDots} label={tUi("Agent 气泡显示")} onClick={() => open('chat:bubble')} />}
        <SettingsRow icon={UserCircle} label={tUi("头像与名字")} value={`${localizeUiCopy(avatarShapes, tUi).find(item => item.id === profile.avatar_shape)?.label || ''} · ${profile.avatar_size}`} onClick={() => open('chat:avatar')} />
        <SettingsRow icon={TextT} label={tUi("字号与字体")} onClick={() => open('chat:text')} />
        <SettingsRow icon={ArrowsOutLineVertical} label={tUi("间距与留白")} value={`${profile.reply_spacing} / ${profile.turn_spacing}`} onClick={() => open('chat:spacing')} />
        <SettingsRow icon={Palette} label={tUi("文本颜色")} onClick={() => open('chat:colors')} />
        <SettingsRow icon={ChatCircleDots} label={tUi("富消息")} onClick={() => open('chat:rich')} />
        <SettingsSwitch icon={ChartBar} label={tUi("生成统计")} checked={preferences.generation_stats_enabled} onChange={value => updatePreferences({ generation_stats_enabled: value })} />
        <SettingsSwitch icon={Tabs} label={tUi("隐藏顶部视图栏")} checked={preferences.conversation_view_tabs_enabled === false} onChange={hidden => updatePreferences({ conversation_view_tabs_enabled: !hidden })} />
        {layout === 'roleplay' && <>
          <SettingsSwitch icon={Clock} label={tUi("聊天时间戳")} checked={preferences.roleplay_timestamps_enabled} onChange={value => updatePreferences({ roleplay_timestamps_enabled: value })} />
          <SettingsSwitch icon={ListNumbers} label={tUi("显示消息楼层")} checked={preferences.roleplay_message_floors_enabled} onChange={value => updatePreferences({ roleplay_message_floors_enabled: value })} />
        </>}
      </SettingsGroup>
    </>;
  } else if (page === 'chat:layout') {
    content = <SettingsGroup><SettingsChoices label={title} options={localizeUiCopy(chatLayouts, tUi).filter(item => !item.disabled)} value={layout} onChange={model.selectLayout} /></SettingsGroup>;
  } else if (page === 'chat:avatar') {
    content = <><SettingsGroup title={tUi("头像形状")}><SettingsChoices label={tUi("头像形状")} options={localizeUiCopy(avatarShapes, tUi).map(shape => ({ ...shape, shape: true, disabled: shape.id === 'portrait' && layout !== 'roleplay' }))} value={profile.avatar_shape} onChange={value => updateProfile({ avatar_shape: value })} /></SettingsGroup>
      <SettingsGroup><div className="mobile-settings-tuners">{tune('avatar_size')}{tune('name_font_size')}{tune('name_avatar_spacing')}</div></SettingsGroup></>;
  } else if (page === 'chat:text') {
    content = <SettingsGroup><div className="settings-typography-control">{view.renderTypographySettings?.()}</div></SettingsGroup>;
  } else if (page === 'chat:spacing') {
    content = <SettingsGroup><div className="mobile-settings-tuners">{tune('line_height_multiplier')}{tune('letter_spacing')}{tune('paragraph_spacing')}{tune('reply_spacing')}{tune('turn_spacing', layout === 'agent' ? tUi("轮次间距") : tUi("消息间距"))}</div></SettingsGroup>;
  } else if (page === 'chat:rich') {
    content = <>
      <SettingsGroup><SettingsSwitch label={tUi("限制富消息运行楼层")} checked={preferences.rich_message_limit_enabled}
        onChange={value => updatePreferences({ rich_message_limit_enabled: value })} />
        {preferences.rich_message_limit_enabled && <div className="mobile-settings-tuners">
          <TunerSliderRow {...localizeUiCopy(richMessageFloorTuner, tUi)} value={preferences.rich_message_floor_limit}
            onChange={value => updatePreferences({ rich_message_floor_limit: Math.round(value) })} />
        </div>}
      </SettingsGroup>
      <p className="mobile-settings-note">{localizeUiCopy(richMessageLimitDescription, tUi)}</p>
    </>;
  } else if (page === 'chat:colors') {
    content = <><SettingsGroup>{localizeUiCopy(textColorOptions, tUi).map(option => <label key={option.key} className="mobile-settings-color"><span>{option.label}</span><input type="color" aria-label={option.label} value={preferences.text_colors[option.key]} onChange={event => model.updateTextColor(option.key, event.target.value)} /></label>)}</SettingsGroup>
      <button type="button" className="mobile-settings-reset" onClick={model.resetTextColors}>{tUi("恢复默认")}</button></>;
  } else if (page === 'chat:style' && layout === 'roleplay') {
    content = <SettingsGroup><div className="chat-display-design ec-style-mobile"><RoleplayStyleControls model={model} /></div></SettingsGroup>;
  } else if (page === 'chat:bubble' && layout === 'agent') {
    content = <SettingsGroup><SettingsSwitch label={tUi("角色气泡")} checked={profile.assistant_bubble_enabled} onChange={value => updateProfile({ assistant_bubble_enabled: value })} /><div className="mobile-settings-tuners">{tune('bubble_corner_radius')}</div></SettingsGroup>;
  } else if (page === 'notifications' && replyNotifications) {
    content = <ReplyNotificationSettings platform={replyNotifications} />;
  } else if (page === 'background' && backgroundRun) {
    content = <BackgroundRunPreferences platform={backgroundRun} />;
  } else if (page === 'permissions' && systemPermissions) {
    content = <SystemPermissionSettings platform={systemPermissions} />;
  } else if (page === 'about') {
    content = <AboutSettings updates={view.appUpdates} />;
  } else if (plugin) {
    content = <div className="mobile-settings-plugin" data-plugin-panel>{view.renderSettingsSection(plugin, () => view.selectPanel('messages'))}</div>;
  } else {
    content = <FailureAlert failure={UNAVAILABLE_SETTING_FAILURE} className="mobile-settings-error" />;
  }
  return <div className="mobile-settings-page" data-settings-page={page}>
    <MobileHeader title={title} back={back} />
    <div ref={scroll} className="mobile-settings-scroll" key={page}>
      {content}
      {['chat:layout', 'chat:avatar', 'chat:text', 'chat:spacing', 'chat:bubble', 'chat:style'].includes(page) && <section className="mobile-settings-preview" aria-label={tUi("实时预览")}><h2>{tUi("实时预览")}</h2><ChatDisplayPreview preferences={preferences} persona={chat.persona} /></section>}
    </div>
  </div>;
}
