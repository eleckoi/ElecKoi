import type { SessionId } from '@deepseek-ai/dsh-session'

export interface RoleplayReplyPart {
  readonly text: string
  readonly speaker?: string
}

export interface RoleplayReplyTransformContext {
  readonly conversationId: string
  readonly sessionId: SessionId
  readonly isSubagent: boolean
  readonly turn: number
  readonly step: number
  readonly source: 'assistant' | 'reply-tool'
  readonly signal?: AbortSignal
}

export interface RoleplayReplyTransform {
  readonly id: string
  readonly order?: number
  transform(
    parts: readonly RoleplayReplyPart[],
    context: RoleplayReplyTransformContext
  ): readonly string[] | undefined | Promise<readonly string[] | undefined>
}

/** 注册角色正文保存前的处理器。原生回复和回复工具使用同一条处理链。 */
export interface RoleplayReplyTransformRegistry {
  /**
   * 注册对角色正文的逐段处理。
   * @param transform - 按收到的顺序为每段返回一条正文，或返回 undefined 保留当前结果。
   * @returns 解除本次注册的函数。
   */
  register(transform: RoleplayReplyTransform): () => void
}
