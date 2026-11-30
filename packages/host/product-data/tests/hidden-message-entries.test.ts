import { describe, expect, it, vi } from 'vitest'
import { migrateHiddenMessageEntries } from '../src/domain/conversations/hiddenMessageEntries'

describe('legacy message entry preferences', () => {
  it('uses the exact character binding and preserves unrelated preferences', () => {
    const bindings = new Map([['old', 'role-a'], ['new', 'role-a'], ['other', 'role-b'], ['unbound', '']])
    const readCharacterId = vi.fn((id: string) => bindings.get(id) ?? '')
    const saved = { pinned_chat_ids: ['old'], hidden_chat_ids: [' old ', 'old', 'new', 'other', 'unbound', 'deleted'] }
    const current = migrateHiddenMessageEntries(saved, readCharacterId)

    expect(current).toEqual({ pinned_chat_ids: ['old'], hidden_message_character_ids: ['role-a', 'role-b'] })
    expect(readCharacterId.mock.calls.map(([id]) => id)).toEqual(['old', 'new', 'other', 'unbound', 'deleted'])
    expect(saved.hidden_chat_ids).toContain('old')
    expect(migrateHiddenMessageEntries(current, readCharacterId)).toBe(current)
    expect(readCharacterId).toHaveBeenCalledTimes(5)
  })

  it('does not re-hide a character after its canonical preference has been cleared', () => {
    const readCharacterId = vi.fn(() => 'role-a')
    expect(migrateHiddenMessageEntries({ hidden_chat_ids: ['old'], hidden_message_character_ids: [] }, readCharacterId))
      .toEqual({ hidden_message_character_ids: [] })
    expect(readCharacterId).not.toHaveBeenCalled()
  })
})
