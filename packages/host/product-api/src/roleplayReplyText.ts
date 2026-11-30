type Speaker = { speakerName: string; speakerId?: string; field?: string }

export type RoleplayReplyBlock = Speaker & { id: string; kind: 'speech'; text: string }

export function roleplayReplySpeakers(meta: unknown): Speaker[] {
  const { speaker, speakers } = (meta ?? {}) as { speaker?: unknown; speakers?: unknown }
  // RETIRE WHEN: supported Session histories and imports all store speakers arrays. Remove the legacy
  // speaker read fallback and its regression coverage together. Reads preserve the stored speaker identity.
  return (Array.isArray(speakers) ? speakers : [speaker]).flatMap(value => {
    if (typeof value?.speakerName !== 'string') return []
    return [{ speakerName: value.speakerName, ...(typeof value.speakerId === 'string' ? { speakerId: value.speakerId } : {}),
      ...(typeof value.field === 'string' ? { field: value.field } : {}) }]
  })
}

export const ROLEPLAY_REPLY_TOOL = 'eleckoi_roleplay_reply'

export function roleplayReplyPreview(text: string): string {
  return [...text.trim()].slice(0, 240).join('')
}

/** Read the confirmed speaker fields from the original DSH tool call. */
export function submittedRoleplayBlocks(speakers: readonly Speaker[], callId: string, readText: (field: string) => unknown,
  onBody?: (block: RoleplayReplyBlock, field: string) => void): RoleplayReplyBlock[] {
  const blocks: RoleplayReplyBlock[] = []
  for (const { field, ...speaker } of speakers) {
    // RETIRE WHEN: supported sessions and imports no longer carry tool replies
    // stored under a role-name key. Remove this implicit key and its history/edit
    // fixtures once every supported receipt supplies the exact content field.
    const key = field ?? speaker.speakerName
    const text = readText(key)
    if (typeof text === 'string' && text.trim()) {
      const block = { id: callId + ':' + blocks.length, kind: 'speech' as const, ...speaker, text }
      blocks.push(block)
      onBody?.(block, key)
    }
  }
  return blocks
}

/** Read ordinary DSH assistant text in the order its speaker tags arrive. */
export function roleplayReplyBlocks(raw: string, speakers: readonly Speaker[], callId: string, streaming = false,
  onBody?: (block: RoleplayReplyBlock, start: number, end: number) => void): RoleplayReplyBlock[] {
  const blocks: RoleplayReplyBlock[] = []
  const append = (speaker: Speaker, start: number, end: number) => {
    const text = raw.slice(start, end)
    if (text.trim() || streaming) {
      const block = { id: `${callId}:${blocks.length}`, kind: 'speech' as const, ...speaker, text }
      blocks.push(block)
      onBody?.(block, start, end)
    }
  }
  const tags = speakers.map(speaker => ({ speaker, opening: `<${speaker.speakerName}>`, closing: `</${speaker.speakerName}>` }))
  let position = 0
  let found = false
  while (position < raw.length) {
    const start = raw.indexOf('<', position)
    if (start < 0) break
    position = start + 1
    const tag = tags.find(({ opening }) => raw.startsWith(opening, start))
    if (!tag) continue
    found = true
    const { speaker, opening, closing } = tag
    const bodyStart = start + opening.length
    const close = raw.indexOf(closing, bodyStart)
    if (close < 0) {
      const body = raw.slice(bodyStart)
      const partial = streaming ? body.lastIndexOf('<') : -1
      append(speaker, bodyStart, partial >= 0 && closing.startsWith(body.slice(partial)) ? bodyStart + partial : raw.length)
      break
    }
    const body = raw.slice(bodyStart, close)
    if (body.trim()) append(speaker, bodyStart, close)
    position = close + closing.length
  }
  const [speaker] = speakers
  if (!found && speaker && speakers.length === 1) {
    const opening = `<${speaker.speakerName}>`
    append(speaker, 0, streaming && opening.startsWith(raw.trimStart()) ? 0 : raw.length)
  }
  return blocks
}

/** Keep successive text from the same speaker together. */
export function appendRoleplayReplyBlock(blocks: RoleplayReplyBlock[], block: RoleplayReplyBlock): RoleplayReplyBlock {
  const previous = blocks.at(-1)
  const sameSpeaker = previous && (previous.speakerId && block.speakerId
    ? previous.speakerId === block.speakerId : previous.speakerName === block.speakerName)
  if (!sameSpeaker) {
    blocks.push(block)
    return block
  }
  if (block.text.trim()) previous.text = previous.text ? `${previous.text}\n\n${block.text}` : block.text
  return previous
}
