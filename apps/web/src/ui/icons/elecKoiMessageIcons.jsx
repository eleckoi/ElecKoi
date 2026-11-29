import { ICON_SYMBOLS, IconCopyOutlineRegular, IconCopyOutlineMedium, IconRefreshOutlineRegular, IconRefreshOutlineMedium, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import thoughtBulb from './thought-bulb.svg';
import agentCopy from './agent-actions/copy.svg';
import agentEdit from './agent-actions/edit.svg';
import agentEditRegular from './agent-actions/edit-regular.svg';
import agentRefresh from './agent-actions/refresh.svg';

const agentActions = { copy: agentCopy, edit: agentEdit, refresh: agentRefresh };
// The DSH medium record outline retains a regular-width filled frame. Bring the frame in line with the strokes inside it.
const processRecord = ICON_SYMBOLS['dsw-icon-browse-outline-medium'].replace(
  'fill="currentColor"></path>',
  'fill="currentColor" stroke="currentColor" stroke-width="0.2" stroke-linejoin="round"></path>',
);
const processRecordUrl = `data:image/svg+xml,${encodeURIComponent(processRecord)}`;

function MessageMaskIcon({ source, className }) {
  return <span aria-hidden="true" className={`message-mask-icon ${className}`} style={{ maskImage: `url("${source}")` }} />;
}

export function AgentMessageActionIcon({ action, weight }) {
  const source = action === 'edit' && weight === 'regular' ? agentEditRegular : agentActions[action];
  return <MessageMaskIcon source={source} className="agent-message-action-icon" />;
}

export function ThoughtBulbIcon({ size = 14, className }) {
  return <span aria-hidden="true" className={className} data-thought-bulb=""
    style={{ display: 'inline-block', width: size, height: size, background: 'currentColor',
      mask: `url("${thoughtBulb}") center / contain no-repeat` }} />;
}

function StrokeIcon({ paths, size = 18, className, viewBox = '0 0 24 24', strokeWidth = 1.9 }) {
  return (
    <svg width={size} height={size} className={className} viewBox={viewBox} fill="none" aria-hidden="true">
      {paths.map((path) => <path key={path} d={path} stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />)}
    </svg>
  )
}

export const MoreDotsIcon = ({ size = 22, className }) => <svg width={size} height={size} className={className} viewBox="0 0 24 24" aria-hidden="true">
  <circle cx="5" cy="12" r="2.25" fill="currentColor" />
  <circle cx="12" cy="12" r="2.25" fill="currentColor" />
  <circle cx="19" cy="12" r="2.25" fill="currentColor" />
</svg>;

export const MessagePencilIcon = ({ size = 18, className }) => <svg width={size} height={size} className={className} viewBox="0 0 512 512" aria-hidden="true">
  <path d="M410 231 422 220 410 231 422 220 388 186 326 124 292 90 280 101 258 124 59 323Q43 339 36 360L1 481Q-3 494 7 504Q17 514 31 511L151 475Q173 469 189 453L388 254L410 231ZM160 399 151 422 160 399 151 422Q145 427 138 429L59 452L82 374Q85 367 89 361L112 352V384Q113 398 128 400H160ZM363 19 348 33 363 19 348 33 326 56 314 67 348 101 410 163 444 197 455 186 478 163 493 149Q511 129 511 103Q511 78 493 58L453 19Q434 0 408 0Q383 0 363 19ZM315 187 171 331 315 187 171 331Q160 340 149 331Q139 319 149 308L293 164Q304 155 315 164Q325 175 315 187Z" fill="currentColor" />
</svg>;
export function ViewProcessIcon() {
  return <MessageMaskIcon source={processRecordUrl} className="message-process-icon" />;
}
export function ReadSettingIcon({ size = 14, className }) {
  return <StrokeIcon size={size} className={className} strokeWidth={1.5} paths={[
    'M12 6C9.4 4.1 5.9 3.5 2.5 4.5V20c3.5-1 6.6-.4 9.5 1.5 2.9-1.9 6-2.5 9.5-1.5V4.5C18 3.5 14.6 4.1 12 6Zm0 0v15.5',
  ]} />;
}
export const CopyIcon = ({ size = 16, className, emphasized = false }) => {
  const Icon = emphasized ? IconCopyOutlineMedium : IconCopyOutlineRegular;
  return <Icon size={size} className={`message-action-wide-glyph${className ? ` ${className}` : ''}`} />;
};
export const RefreshMessageIcon = ({ size = 16, className, emphasized = false }) => {
  const Icon = emphasized ? IconRefreshOutlineMedium : IconRefreshOutlineRegular;
  return <Icon size={size} className={`message-action-wide-glyph${className ? ` ${className}` : ''}`} />;
};
export const MessageChevronRightIcon = ({ size = 18, className }) => <IconChevronRightOutlineRegular size={size} className={className} />;

export function SearchSettingIcon({ size = 20, className }) {
  return <svg width={size} height={size} className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M5.2 3.5h9.5c.93 0 1.4.47 1.4 1.4v7.33M5.2 3.5c-.93 0-1.4.47-1.4 1.4v13.3c0 1 .5 1.5 1.5 1.5H14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M7 3.5V9l1.8-1.2L10.6 9V3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="16.6" cy="16.4" r="4.2" stroke="currentColor" strokeWidth="1.5" /><path d="m19.57 19.37 2.43 2.43" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>;
}

export function ToolWrenchIcon({ size = 18, className }) {
  return <svg width={size} height={size} className={className} viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M14 3.3a3.8 3.8 0 0 1-4.8 4.8l-5.1 5.1a1.6 1.6 0 1 1-2.3-2.3l5.1-5.1A3.8 3.8 0 0 1 11.7 1L9.4 3.3l2.3 2.3L14 3.3Z" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
