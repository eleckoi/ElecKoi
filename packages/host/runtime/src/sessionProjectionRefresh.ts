import { checkSessionLog, SessionId, type SessionLogOffset, type SessionEvent, type SessionHeader, type SessionStore } from '@deepseek-ai/dsh-session'
import { ArraySessionData, type SessionDataService } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

export interface SessionProjectionRefreshContext {
  sessions: Pick<SessionStore, 'messageProjections'>
  sessionData: SessionDataService
  sessionPersistence: {
    open(id: SessionId, access: 'read'): Promise<{
      header: SessionHeader
      inheritedEventCount: SessionLogOffset
      read(): Promise<{ events: readonly SessionEvent[] }>
      close(): Promise<void>
    }>
  }
  sessionProjectionCache: { write(session: Session): Promise<void> }
}

/** Rebuild derived checkpoints after a closed log rewrite without trusting old sequence watermarks. */
export async function refreshSessionProjections(ctx: SessionProjectionRefreshContext, sessionId: string): Promise<void> {
  const handle = await ctx.sessionPersistence.open(SessionId(sessionId), 'read')
  try {
    const { events } = await handle.read()
    const log = checkSessionLog(SessionId(sessionId), handle.header, events, handle.inheritedEventCount, 'snapshot')
    const session = Session.fromData(new ArraySessionData(log, ctx.sessionData), {
      mode: 'restore', projections: ctx.sessions.messageProjections,
    })
    // The detached data has no seeded checkpoint. The official cache folds it
    // from the edited log on write, independently of the previous live Session.
    await ctx.sessionProjectionCache.write(session)
  } finally { await handle.close() }
}
