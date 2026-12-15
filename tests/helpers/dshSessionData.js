import { checkSessionLog } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

/** Use official detached data to build fixture history without writing a live log. */
export function detachedSession(ctx, id, events, header, inheritedEventCount, projections) {
  const log = checkSessionLog(id, header, events, inheritedEventCount, 'snapshot')
  return Session.fromData(new ArraySessionData(log, ctx.sessionData), { mode: header ? 'restore' : 'create', projections })
}
