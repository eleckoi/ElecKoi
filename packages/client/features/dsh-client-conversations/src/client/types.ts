import type { ConversationMessageDisplayInput, ConversationMessageDisplayResult, ConversationMessageEdit, ConversationVariableConfiguration } from '@eleckoi/dsh-product-api/types'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionEventLike, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConversationSummary, ConversationCreateInput, ConversationDetailsMetadata, ConversationMessageMetadata, ConversationModelSelection, AuthorConversationState, VariableJsonValue, VariableViewerTimeline } from '@eleckoi/dsh-product-api/types'
import type { TrajectorySnapshot } from '@deepseek-ai/dsh-client-ui-trajectory/client'
import type { FileUploadProgress } from '@deepseek-ai/dsh-client-file-upload/client'
import type { TurnTailChatData } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ConversationRequestPreview, ConversationRequestPreviewSummary } from '@eleckoi/dsh-product-api/types'
import type { SessionStatsProjection } from '@deepseek-ai/dsh-session-stats/client'
import type { TokenUsageProjection, ContextPressureProjection, ContextBreakdownProjection } from '@deepseek-ai/dsh-token-meter/client'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { eleckoiConversations: unknown }
}

export interface ConversationProcessItem { id: string; kind: 'tool' | 'command' | 'file_change' | 'compaction' | 'subagent' | 'action' | 'narrative' | 'reasoning'; status: 'running' | 'complete' | 'error' | 'cancelled'; toolName: string; arguments: string; summary: string; detail: string; displayDetail?: string; startedAtMillis: number; completedAtMillis?: number; parentId?: string; delegatedModel?: string }
/** 尚未进入正式 Session 的图片预览。 */
export interface ConversationPendingImage { attachmentId: string; name: string; dataUrl: string; width?: number; height?: number }
/** 生图结果和原始 AI 回复的明确关联；提示词从回复解析。 */
export interface ConversationGeneratedImage extends Partial<ImageAttachmentRef> { id: string; batchId: string; frameId: number; status: 'generating' | 'ready' | 'failed'; error?: string; name?: string; width: number; height: number }
/** 尚未进入正式 Session 的文件信息。 */
export interface ConversationPendingFile { attachmentId: string; name: string; bytes: number }
/** 官方 Session 消息和产品显示资料；正文尚未投影时 content 可以不存在。 */
export interface ConversationClientMessage extends Omit<ConversationMessageMetadata, 'dshTurn'> {
  content?: string
  displayContent?: string
  roleplayReply?: true
  roleplayBlocks?: ConversationMessageDisplayInput['roleplayBlocks']
  roleplayGroups?: ConversationMessageDisplayResult['roleplayGroups']
  /** DSH steps whose spoken text is already rendered in the chat. */
  roleplayBodyNodeKeys?: string[]
  status: 'complete' | 'streaming' | 'error' | 'cancelled'
  sequence?: number
  productSequence?: number
  sessionEventSeq?: number
  branchEventSeq?: number
  /** null 表示输入还没有进入正式轮次。 */
  dshTurn?: number | null
  requestId?: string
  /** 正式原生历史；缺失时不能以显示变量或当前变量代替。 */
  nativeVariableStateJson?: string
  /** 是否存在正式消息快照；显示用空对象不代表历史快照存在。 */
  variableSnapshotAvailable?: boolean
  /** 重新生成后由正式输入延续记录关联的用户事件。 */
  inputEventSeq?: number
  process?: ConversationProcessItem[]
  /** 官方轮次起止时间；分页缺失边界时不推算耗时。 */
  processTiming?: { startedAtMillis?: number; completedAtMillis?: number }
  dshMessageId?: string
  runtimeSessionId?: string
  renderKey?: string
  dshNodeKey?: string
  turnUsage?: TurnTailChatData['tokenUsage']
  inputImageAttachments?: (ImageAttachmentRef | ConversationPendingImage)[]
  generatedImageAttachments?: ConversationGeneratedImage[]
  inputFileAttachments?: (FileAttachmentRef | ConversationPendingFile)[]
}
export interface ConversationClientDetails extends Omit<ConversationDetailsMetadata, 'messages'> { messages: ConversationClientMessage[]; replace?: boolean }
export interface ConversationCatalogSnapshot { status: 'loading' | 'ready' | 'error'; items: ConversationSummary[]; error: string }
export interface ConversationDetailsSnapshot { id: string; status: 'idle' | 'loading' | 'ready' | 'error'; details: ConversationClientDetails | null; runtimeSessionId?: string; error: string }
export interface ConversationStreamSnapshot { id: string; status: 'idle' | 'running' | 'complete' | 'error'; runId: string; requestId: string; messageId: string; nodeKey: string; dshTurn?: number; renderKey?: string; sequence: number; content: string; process: ConversationProcessItem[]; error: string }
export type ConversationGenerationEvent = Extract<SessionEventLike, { type: 'turn/start' | 'turn/end' | 'assistant/message' }>
/** 实时追加与历史基线严格区分；不持久化、不回放已结束轮次的通知。 */
export interface ConversationGenerationChange {
  conversationId: string
  runtimeSessionId: string
  kind: 'live' | 'baseline' | 'released'
  running: boolean
  events: readonly ConversationGenerationEvent[]
}
export type ConversationGenerationReply = { status: 'pending' }
  | { status: 'ready'; message: ConversationClientMessage | null }
  | { status: 'unavailable'; reason: string }
export interface ConversationChatSnapshot {
  details: ConversationDetailsSnapshot
  stream: ConversationStreamSnapshot
  liveChange?: { previous: ConversationDetailsSnapshot; indices: readonly number[] }
}
/** 当前聊天的 DSH 统计显示快照；重新生成期间保留至新步骤结算。 */
export interface ConversationStatsSnapshot {
  id: string
  stats: {
    sessionStats?: SessionStatsProjection
    tokenUsage?: TokenUsageProjection
    contextPressure?: ContextPressureProjection
    contextBreakdown?: ContextBreakdownProjection
  } | null
}
export interface ConversationTimelineSnapshot { id: string; status: 'idle' | 'loading' | 'ready' | 'error'; timeline: VariableViewerTimeline | null; error: string }
export interface ConversationSelection { active_conversation_id: string; preferred_sessions: Record<string, string> }
export interface ConversationUploadedFile { id: string; receiptId: string; attachmentId: string; name: string; bytes: number }
export interface ConversationSendInput { conversationId: string; requestId: string; text?: string; mode?: 'steer' | 'queue'; signal?: AbortSignal; images?: { mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; data: string; name?: string }[]; files?: string[] }
export interface ConversationRegenerateInput { conversationId: string; requestId: string; eventSeq: number; replacementMessage?: string; signal?: AbortSignal }
export interface ConversationRunResult { details: ConversationClientDetails | null; cancelled: boolean }
export interface ConversationMessageRegenerationInput extends Omit<ConversationRegenerateInput, 'eventSeq'> {
  messageId: string
  requireReply?: boolean
}
export type ConversationMessageRegenerationFailure = 'chat-not-ready' | 'invalid-target' | 'missing-target' | 'missing-input' | 'unpersisted-input'
export type ConversationMessageRegenerationResult =
  | { kind: 'rejected'; reason: ConversationMessageRegenerationFailure }
  | (ConversationRunResult & { kind: 'run'; runtimeSessionId: string; inputEventSeq: number })

/** 管理聊天目录、官方 Session 的消息显示、提交、停止、回退和角色资料。 */
export interface ElecKoiConversations {
  /**
   * 订阅当前运行期间实际发起的请求目录；取消时释放订阅。
   * @param id - 聊天编号。
   * @param onChange - 接收不含正文的请求目录。
   * @param signal - 关闭弹窗或切换聊天时取消订阅。
   * @returns 订阅结束后完成；失败会拒绝 Promise。
   */
  observeRequestPreviews(id: string, onChange: (requests: ConversationRequestPreviewSummary[]) => void, signal: AbortSignal): Promise<void>
  /**
   * 读取当前运行期间某次实际请求的正文；不提供关闭后的恢复。
   * @param id - 聊天编号。
   * @param requestId - 请求目录中的标识。
   * @param signal - 切换请求时取消读取。
   * @returns 实际发送顺序与可读正文。
   */
  readRequestPreview(id: string, requestId: string, signal: AbortSignal): Promise<ConversationRequestPreview>
  /**
   * 读取聊天目录的页面状态。
   * @returns 当前页面保存的状态对象。
   */
  getSnapshot(): ConversationCatalogSnapshot
  /**
   * 订阅聊天目录变化。
   * @param listener - 状态变化回调。
   * @returns 取消本次订阅的函数。
   */
  subscribe(listener: () => void): () => void
  /**
   * 读取当前打开聊天的消息和加载状态。
   * @returns 当前页面保存的状态对象。
   */
  getDetailsSnapshot(): ConversationDetailsSnapshot
  /**
   * 读取当前聊天已经就绪的正式 Session 引用，生命周期由聊天服务持有，调用者不得释放。
   * @param runtimeSessionId - 必须与当前聊天一致的正式 Session 编号。
   * @returns 已就绪的借用引用；尚未就绪或身份不一致时返回 null。
   */
  getSessionReference(runtimeSessionId: string): SessionReference | null
  /**
   * 订阅当前聊天的消息变化。
   * @param listener - 状态变化回调。
   * @returns 取消本次订阅的函数。
   */
  subscribeDetails(listener: () => void): () => void
  /**
   * 读取当前聊天的统计显示快照。
   * @returns 来自 DSH 投影、在重新生成期间保持连续的统计。
   */
  getStatsSnapshot(): ConversationStatsSnapshot
  /**
   * 订阅当前聊天的统计显示变化。
   * @param listener - 状态变化回调。
   * @returns 取消本次订阅的函数。
   */
  subscribeStats(listener: () => void): () => void
  /**
   * 同时读取当前聊天的消息和生成状态。
   * @returns 当前页面保存的状态对象。
   */
  getChatSnapshot(): ConversationChatSnapshot
  /**
   * 订阅聊天消息或生成状态变化。
   * @param listener - 状态变化回调。
   * @returns 取消本次订阅的函数。
   */
  subscribeChat(listener: () => void): () => void
  /**
   * 读取当前变量时间线的状态。
   * @returns 当前页面保存的状态对象。
   */
  getTimelineSnapshot(): ConversationTimelineSnapshot
  /**
   * 订阅变量时间线变化。
   * @param listener - 状态变化回调。
   * @returns 取消本次订阅的函数。
   */
  subscribeTimeline(listener: () => void): () => void
  /**
   * 读取当前回复的流式正文和处理过程。
   * @returns 当前页面保存的状态对象。
   */
  getStreamSnapshot(): ConversationStreamSnapshot
  /**
   * 读取同一 Session 的正式图片资源，复用官方图片所有者。
   * @param conversationId - ElecKoi 聊天编号。
   * @param attachment - 正式图片引用。
   * @returns 浏览器可加载的资源 URL。
   */
  readImage(conversationId: string, attachment: ImageAttachmentRef | ConversationGeneratedImage): Promise<string>
  /**
   * 同步取得官方会话缓存中的预览，不发起读取或改变资源归属。
   * @param conversationId - ElecKoi 聊天编号。
   * @param attachment - 正式图片引用。
   * @returns 已有预览 URL，未缓存时为 undefined。
   */
  peekImage(conversationId: string, attachment: ImageAttachmentRef | ConversationGeneratedImage): string | undefined
  /**
   * 用原始 AI 回复中的提示词重新生成选中的一张图片。
   * @param conversationId - ElecKoi 聊天编号。
   * @param image - 明确的批次和图片编号。
   * @returns 图片替换和聊天投影刷新完成。
   */
  regenerateImage(conversationId: string, image: ConversationGeneratedImage): Promise<void>
  /**
   * 订阅当前回复的流式输出。
   * @param listener - 状态变化回调。
   * @returns 取消本次订阅的函数。
   */
  subscribeStream(listener: () => void): () => void
  /**
   * 订阅当前正式 Session 的生成边界；基线只用于同步正在观察的轮次，不代表新生成。
   * @param listener - 接收当前绑定身份、实时事件或重建基线。
   * @returns 取消本次订阅的函数。
   */
  subscribeGeneration(listener: (change: ConversationGenerationChange) => void): () => void
  /**
   * 按正式生成身份读取结算后的显示消息；空消息只在明确关闭节点确认后返回。
   * @param runtimeSessionId - 当前绑定的正式 Session。
   * @param turn - 已结束的正式轮次。
   * @param eventSeq - 对应 assistant/message 的正式事件位置。
   * @returns 投影等待、唯一结算消息或明确不可用原因。
   */
  getGenerationReply(runtimeSessionId: string, turn: number, eventSeq: number): ConversationGenerationReply
  /**
   * 重新读取聊天目录。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  refresh(): Promise<ConversationSummary[]>
  /**
   * 读取当前聊天官方输入框的实际草稿，不读取页面内部状态。
   * @param conversationId - 当前聊天编号。
   * @returns 官方输入框的文本投影；未就绪或不属于当前聊天时抛出错误。
   */
  readInputDraft(conversationId: string): string
  /**
   * 通过官方输入框写入草稿，保留其编辑与引用处理规则。
   * @param conversationId - 当前聊天编号。
   * @param text - 要写入的完整文本。
   * @returns 官方输入框接受的实际文本。
   */
  writeInputDraft(conversationId: string, text: string): string
  /**
   * 请求官方输入框提交当前草稿及其附件，不等待生成完成。
   * @param conversationId - 当前聊天编号。
   * @returns 是否请求了提交；空输入或正在裁决、提交时返回 false。
   */
  submitInput(conversationId: string): boolean
  /**
   * 创建聊天并返回关联的官方 Session 编号和产品消息元数据。
   * @param input - 本次创建、提交或重新生成所需数据。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  create(input: ConversationCreateInput): Promise<ConversationClientDetails>
  /**
   * 打开聊天；切换到其他聊天后，过期请求返回 null。
   * @param id - 要打开或读取的聊天编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  open(id: string): Promise<ConversationClientDetails | null>
  /**
   * 读取更早消息；当前聊天或分页位置已改变时返回 null。
   * @param expectedId - 发起分页时的聊天编号。
   * @param expectedBeforeSequence - 发起分页时的上一页边界。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  pageOlder(expectedId: string, expectedBeforeSequence: number): Promise<ConversationClientDetails | null>
  /**
   * 打开指定聊天的变量时间线。
   * @param id - 要打开或读取的聊天编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  openTimeline(id: string): Promise<VariableViewerTimeline | null>
  /**
   * 读取当前会话的关联及可用版本，不改变编辑器选中版本。
   * @param conversationId - 当前聊天编号。
   * @returns 当前关联与本角色的可用版本目录。
   */
  readVariableConfiguration(conversationId: string): Promise<ConversationVariableConfiguration>
  /**
   * 显式切换当前会话的关联，保留值和历史，过期选择由 Host 拒绝。
   * @param conversationId - 当前聊天编号。
   * @param versionId - 目标版本编号，空字符串取消关联。
   * @param expectedVersionId - 界面读取的原关联编号。
   * @returns 已保存的关联与版本目录。
   */
  selectVariableVersion(conversationId: string, versionId: string, expectedVersionId: string): Promise<ConversationVariableConfiguration>
  /**
   * 关闭指定聊天的变量时间线订阅。
   * @param id - 要打开或读取的聊天编号。
   * @returns 操作完成。
   */
  closeTimeline(id: string): void
  /**
   * 通过官方文件上传服务上传附件，返回可提交的附件编号。
   * @param conversationId - ElecKoi 聊天编号。
   * @param file - 浏览器 File 对象。
   * @param options - 上传取消信号和进度回调。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  uploadFile(conversationId: string, file: File, options?: { signal?: AbortSignal; onProgress?: (progress: FileUploadProgress) => void }): Promise<ConversationUploadedFile>
  /**
   * 仅为角色聊天目录拥有的 Session 准备文本并校验当前聊天；其他 Session 沿官方发送流程。
   * @param input - 本次创建、提交或重新生成所需数据。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  prepareNativeInput(input: { sessionId: string; text?: string; signal?: AbortSignal }): Promise<{ kind: 'success' } | { kind: 'error'; text: string }>
  /**
   * 通过官方 Session 提交用户输入，并等待本次请求结束。
   * @param input - 本次创建、提交或重新生成所需数据。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  send(input: ConversationSendInput): Promise<ConversationRunResult>
  /**
   * 在同一聊天和 Session 中回退并重新生成指定用户输入。
   * @param input - 本次创建、提交或重新生成所需数据。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  regenerate(input: ConversationRegenerateInput): Promise<ConversationRunResult>
  /**
   * 在当前聊天中从选定消息确定唯一的正式用户输入，再走原有重生成流程。
   * @param input - 聊天、目标消息编号、本次请求与可选输入修改。
   * @returns 目标无法确认的原因，或本次重生成的结果及其原输入身份。
   */
  regenerateFromMessage(input: ConversationMessageRegenerationInput): Promise<ConversationMessageRegenerationResult>
  /**
   * 停止指定请求；未匹配当前运行请求时返回 false。
   * @param conversationId - ElecKoi 聊天编号。
   * @param requestId - 本次提交的唯一请求编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  cancelRequest(conversationId: string, requestId: string): Promise<boolean>
  /**
   * 停止当前打开聊天的生成，包括由官方输入框提交的请求。
   * @param conversationId - 当前 ElecKoi 聊天编号。
   * @returns 匹配正在执行的请求或 Session 时返回 true；不取消其他聊天。
   */
  cancelGeneration(conversationId: string): Promise<boolean>
  /**
   * 读取当前聊天及各角色首选聊天。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  readSelection(): Promise<ConversationSelection>
  /**
   * 保存当前聊天及各角色首选聊天。
   * @param value - 完整待保存的聊天选择。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  saveSelection(value: ConversationSelection): Promise<ConversationSelection>
  /**
   * 读取指定聊天的官方会话模型；空编号读取新会话默认模型。
   * @param conversationId - ElecKoi 聊天编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  readModelSelection(conversationId: string): Promise<ConversationModelSelection>
  /**
   * 读取官方轨迹投影，必要时先打开目标聊天。
   * @param conversationId - ElecKoi 聊天编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  readTrajectory(conversationId: string): Promise<TrajectorySnapshot>
  /**
   * 导出聊天资料和官方 Session 轨迹的归档 JSON。
   * @param conversationId - ElecKoi 聊天编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  exportArchive(conversationId: string): Promise<string>
  /**
   * 导入归档到指定角色，返回新聊天编号。
   * @param characterId - 角色编号。
   * @param json - 聊天归档 JSON 文本。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  importArchive(characterId: string, json: string): Promise<string>
  /**
   * 在文件管理器中显示聊天附件。
   * @param conversationId - ElecKoi 聊天编号。
   * @param attachmentId - 官方附件编号。
   * @param name - 附件文件名。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  revealFile(conversationId: string, attachmentId: string, name: string): Promise<void>
  /**
   * 通过官方控制器选择指定聊天的模型并更新新会话默认值；空编号只更新默认值。
   * @param conversationId - ElecKoi 聊天编号。
   * @param selection - 模型提供商、模型编号和可选推理档位。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  selectModel(conversationId: string, selection: ConversationModelSelection): Promise<ConversationModelSelection>
  /**
   * 切换聊天开场白并刷新消息。
   * @param conversationId - ElecKoi 聊天编号。
   * @param openingId - 开场白编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  selectOpening(conversationId: string, openingId: string): Promise<ConversationClientDetails | null>
  /**
   * 修改聊天开场白并刷新消息。
   * @param conversationId - ElecKoi 聊天编号。
   * @param content - 完整正文，或按原顺序提交的多人回复各段正文。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  updateOpening(conversationId: string, content: string): Promise<ConversationClientDetails | null>
  /**
   * 在当前页面记住一个角色的首选聊天。
   * @param characterId - 角色编号。
   * @param sessionId - 目标聊天编号。
   * @returns 操作完成。
   */
  rememberSession(characterId: string, sessionId: string): void
  /**
   * 读取当前页面记住的角色首选聊天。
   * @param characterId - 角色编号。
   * @returns 当前页面记住的聊天编号；未选择时为空字符串。
   */
  preferredSession(characterId: string): string
  /**
   * 清除页面中匹配的首选聊天。
   * @param characterId - 角色编号。
   * @param sessionId - 目标聊天编号。
   * @returns 操作完成。
   */
  forgetSession(characterId: string, sessionId: string): void
  /**
   * 读取当前聊天的有效设定库、变量配置和变量状态，保留完整设定字段。
   * @param conversationId - ElecKoi 聊天编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  readAuthorState(conversationId: string): Promise<AuthorConversationState>
  /**
   * 替换当前聊天变量；正在生成时由 Host 拒绝修改。
   * @param conversationId - ElecKoi 聊天编号。
   * @param state - 完整的新变量对象。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  replaceAuthorVariableState(conversationId: string, state: Record<string, VariableJsonValue>): Promise<Record<string, VariableJsonValue>>
  /**
   * 修改官方 Session 中的一条消息并刷新聊天显示。
   * @param conversationId - ElecKoi 聊天编号。
   * @param eventSeq - 官方 Session 中消息的事件序号。
   * @param role - 要修改或回退的消息角色。
   * @param content - 要保存的消息文本。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  editMessage(conversationId: string, eventSeq: number, role: 'user' | 'assistant', content: ConversationMessageEdit): Promise<ConversationClientDetails | null>
  /**
   * 从指定消息起回退聊天并刷新显示。
   * @param conversationId - ElecKoi 聊天编号。
   * @param eventSeq - 官方 Session 中消息的事件序号。
   * @param role - 要修改或回退的消息角色。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  deleteMessagesFrom(conversationId: string, eventSeq: number, role: 'user' | 'assistant'): Promise<{
    details: ConversationClientDetails | null
    deletedMessageCount: number
    remainingMessageCount: number
  }>
  /**
   * 删除聊天及对应 Session，刷新目录。
   * @param conversationId - ElecKoi 聊天编号。
   * @returns 操作结果，字段见返回类型；异步失败会拒绝 Promise。
   */
  delete(conversationId: string): Promise<void>
  /**
   * 从已完成回复的 DSH 轮次结尾创建独立聊天。
   * @param conversationId - 原聊天编号。
   * @param atSeq - 要保留的轮次结尾事件序号。
   * @param title - 新聊天标题。
   * @returns 新聊天编号。
   */
  fork(conversationId: string, atSeq: number, title: string): Promise<string>
  /**
   * 读取页面中的模型选择。
   * @returns 当前页面保存的状态对象。
   */
  getModelSelectionSnapshot(): ConversationModelSelection
  /**
   * 订阅模型选择变化。
   * @param listener - 状态变化回调。
   * @returns 取消本次订阅的函数。
   */
  subscribeModelSelection(listener: () => void): () => void
}

declare module '@deepseek-ai/cordis' { interface Context { eleckoiConversations: ElecKoiConversations } }
export declare function apply(ctx: Context): void
export declare const inject: string[]
