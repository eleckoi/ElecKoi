import { ELECKOI_FAILURE_CODES } from "@shared/contracts/errors/codes";
import { DesktopError } from "@shared/foundation/DesktopError";
import { conversationPreviewText } from "../../../ui/messages/conversationPreviewText.js";

const mappedMessages = new WeakMap();
const EMPTY_ITEMS = Object.freeze([]);
export function mapMessage(message) {
  const previous = mappedMessages.get(message);
  if (previous) return previous;
  const mapped = {
    id: message.id,
    renderKey: message.renderKey,
    runtimeSessionId: message.runtimeSessionId || '',
    dshMessageId: message.dshMessageId || '',
    dshNodeKey: message.dshNodeKey || '',
    requestId: message.requestId || '',
    sessionEventSeq: message.sessionEventSeq,
    branchEventSeq: message.branchEventSeq,
    dshTurn: message.dshTurn,
    inputEventSeq: message.inputEventSeq,
    conversationId: message.conversationId,
    sequence: message.sequence,
    messageIndex: message.messageIndex,
    role: message.role,
    content: message.content,
    displayContent: message.displayContent,
    roleplayReply: message.roleplayReply,
    roleplayBlocks: message.roleplayBlocks,
    roleplayBodyNodeKeys: message.roleplayBodyNodeKeys,
    roleplayGroups: message.roleplayGroups,
    variableStateJson: message.variableStateJson || '{}',
    created_at: message.createdAt,
    status: message.status,
    pending: message.status === "streaming",
    process: message.process || EMPTY_ITEMS,
    processTiming: message.processTiming,
    turnUsage: message.turnUsage,
    inputImageAttachments: message.inputImageAttachments || EMPTY_ITEMS,
    generatedImageAttachments: message.generatedImageAttachments || EMPTY_ITEMS,
    inputFileAttachments: message.inputFileAttachments || EMPTY_ITEMS,
    openingOptions: message.openingOptions || EMPTY_ITEMS,
    selectedOpeningId: message.selectedOpeningId || '',
    canChangeOpening: message.canChangeOpening === true,
  };
  mappedMessages.set(message, mapped);
  return mapped;
}

export function mapConversation(conversation, metadata = conversation.metadata || {}) {
  const characterPersona = metadata.characterPersona || {};
  return {
    id: conversation.id,
    title: conversation.title,
    summary: conversationPreviewText(conversation.preview),
    created_at: conversation.createdAt,
    updated_at: conversation.updatedAt,
    character_id: metadata.characterId || "",
    character_name: metadata.characterName || characterPersona.assistant_name || conversation.title || "未命名角色",
    character_avatar: metadata.characterAvatar || characterPersona.assistant_avatar || "",
    character_persona: characterPersona,
  };
}

export function mapConversations(conversations) {
  return conversations.map((item) => mapConversation(item, item.metadata));
}

export function mapChatDetails(details) {
  return {
    ...mapConversation(details.conversation, details.metadata),
    runtimeSessionId: details.runtimeSessionId || '',
    messages: details.messages.map(mapMessage),
    messages_has_more: Boolean(details.hasMore),
    messages_before_sequence: details.beforeSequence ?? null,
  };
}

export async function getChat(sessionId, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const details = await model.open(sessionId);
  return details ? { chat: mapChatDetails(details) } : null;
}

export async function getChatMessages(sessionId, options = {}) {
  if (!options.model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const page = await options.model.pageOlder(sessionId, options.beforeSequence);
  if (!page) return null;
  return {
    messages: page.messages.map(mapMessage),
    replace: page.replace === true,
    has_more: page.hasMore,
    before_sequence: page.beforeSequence,
  };
}

export async function createChat(title, role = {}, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const input = {
    title: title || "新对话",
    metadata: {
      characterId: role.id || role.character_id || "",
      characterName: role.name || role.character_name || role.assistant_name || title || "未命名角色",
      characterAvatar: role.avatar || role.character_avatar || role.assistant_avatar || "",
      characterPersona: role,
    },
  };
  const details = await model.create(input);
  return { chat: mapChatDetails(details) };
}

export async function deleteChat(sessionId, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  await model.delete(sessionId);
  return { ok: true };
}

export function forkChat(sessionId, atSeq, title, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  return model.fork(sessionId, atSeq, title);
}

export async function exportChatHistory(sessionId, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  return { json: await model.exportArchive(sessionId) };
}

export async function importChatHistory(characterId, json, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  return { conversationId: await model.importArchive(characterId, json) };
}

export async function deleteChatMessagesFrom(sessionId, message, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const result = await model.deleteMessagesFrom(
    sessionId,
    Number(message?.sessionEventSeq),
    message?.role,
  );
  return { ...result, chat: mapChatDetails(result.details) };
}

export async function editChatMessage(sessionId, message, content, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const details = await model.editMessage(
    sessionId,
    Number(message?.sessionEventSeq),
    message?.role,
    content,
  );
  return { chat: mapChatDetails(details) };
}

export async function selectChatOpening(sessionId, openingId, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const details = await model.selectOpening(sessionId, openingId);
  return { chat: mapChatDetails(details) };
}

export async function updateChatOpening(sessionId, content, { model } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const details = await model.updateOpening(sessionId, content);
  return { chat: mapChatDetails(details) };
}

export async function sendChatMessage(payload, requestId = "", { model, signal } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const result = await model.send({
    conversationId: payload.session_id,
    requestId,
    text: payload.message,
    images: payload.images || [],
    files: payload.files || [],
    ...(payload.mode ? { mode: payload.mode } : {}),
    ...(signal ? { signal } : {}),
  });
  return { session_id: payload.session_id, chat: mapChatDetails(result.details), cancelled: result.cancelled };
}

export function revealChatFile(conversationId, attachmentId, name, { model } = {}) {
  if (!model) return Promise.reject(new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" }));
  return model.revealFile(conversationId, attachmentId, name);
}

const regenerationFailures = {
  'chat-not-ready': [ELECKOI_FAILURE_CODES.lifecycleNotReady, '聊天消息尚未就绪', { what: '聊天消息' }],
  'invalid-target': [ELECKOI_FAILURE_CODES.inputInvalid, '重新生成需要明确的消息，修改后的输入不能为空', { field: '聊天消息' }],
  'missing-target': [ELECKOI_FAILURE_CODES.lookupNotFound, '没有找到要重新生成的消息', { what: '要重新生成的消息' }],
  'missing-input': [ELECKOI_FAILURE_CODES.lookupNotFound, '没有找到这条回复对应的唯一用户输入', { what: '这条回复对应的用户输入' }],
  'unpersisted-input': [ELECKOI_FAILURE_CODES.lookupNotFound, '找不到这条输入对应的 DSH 消息', { what: '这条输入对应的 DSH 消息' }],
};

export async function regenerateChatMessage(sessionId, messageId, requestId, { model, signal, replacementMessage } = {}) {
  if (!model) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "DSH 聊天服务尚未就绪", { what: "聊天服务" });
  const result = await model.regenerateFromMessage({
    conversationId: sessionId,
    messageId,
    requestId,
    ...(replacementMessage === undefined ? {} : { replacementMessage }),
    ...(signal ? { signal } : {}),
  });
  if (result.kind === 'rejected') throw new DesktopError(...regenerationFailures[result.reason]);
  return { session_id: sessionId, chat: mapChatDetails(result.details), cancelled: result.cancelled };
}
