import type { Context } from '@deepseek-ai/cordis'
import type { Message } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'

export interface ModelRequestTransformContext {
  readonly conversationId: string
  readonly sessionId: SessionId
  readonly isSubagent: boolean
  readonly turn: number
  readonly step: number
  readonly provider: string
  readonly model: string
  readonly signal?: AbortSignal
}

export interface ModelRequestTransform {
  /** Stable ID within the Host. */
  readonly id: string
  /** Lower values run first. Equal values run in ascending ID order. Default: 0. */
  readonly order?: number
  /** Return a message list, or undefined to keep the preceding result. */
  transform(
    messages: readonly Message[],
    request: ModelRequestTransformContext
  ): readonly Message[] | undefined | Promise<readonly Message[] | undefined>
}

/** 角色主 Agent 与子 Agent 的 Host 请求消息处理器注册入口。 */
export interface ModelRequestTransformRegistry {
  /**
   * 注册一次发送前处理。
   * @param transform - 具有唯一 ID 和可选顺序的消息处理器。
   * @returns 解除本次注册的函数。
   */
  register(transform: ModelRequestTransform): () => void
}

export class ModelRequestTransforms implements ModelRequestTransformRegistry {
  constructor(ctx: Context)
  register: ModelRequestTransformRegistry['register']
  apply(messages: readonly Message[], request: ModelRequestTransformContext): Promise<readonly Message[]>
}
