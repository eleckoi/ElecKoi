import type { SessionId } from '@deepseek-ai/dsh-session'

export interface SettingSelectionCandidate {
  readonly id: string
  readonly title: string
  readonly content: string
  readonly triggerMode: 'always' | 'agent_tool'
  readonly agentReadStrategy?: 'normal' | 'required' | 'keyword'
  readonly agentSelectionHint?: string
}

export interface SettingSelectionContext {
  readonly conversationId: string
  readonly sessionId: SessionId
  readonly input: string
  readonly signal?: AbortSignal
}

export interface SettingSelectionTransform {
  readonly id: string
  readonly order?: number
  transform(
    candidates: readonly SettingSelectionCandidate[],
    context: SettingSelectionContext
  ): readonly string[] | undefined | Promise<readonly string[] | undefined>
}

/** 注册角色设定候选筛选。直插、必读、关键词匹配与工具读取共用筛选结果。 */
export interface SettingSelectionTransformRegistry {
  /**
   * 注册仅影响当前运行的筛选。
   * @param transform - 返回需要保留的候选 ID，或返回 undefined 沿用上一结果。
   * @returns 解除本次注册的函数。
   */
  register(transform: SettingSelectionTransform): () => void
}
