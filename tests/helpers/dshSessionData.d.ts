import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent, SessionHeader, SessionId, SessionLogOffset, SessionMessageProjection } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session-store'

export function detachedSession(
  ctx: Pick<Context, 'sessionData'>, id: SessionId, events?: readonly SessionEvent[], header?: SessionHeader,
  inheritedEventCount?: SessionLogOffset, projections?: readonly SessionMessageProjection[]
): Session
