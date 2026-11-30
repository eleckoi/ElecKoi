import { describe, expect, it } from "vitest";
import { normalizeChatItemCharacter } from "../../src/modules/chat/model/chatCharacter.js";
import {
  applyLatestCharactersToSessions,
  collapseSessionsByCharacter,
  createCharacterLookup,
  currentChatTitle,
  filterHiddenConversationEntries,
  hideConversationEntry,
  restoreConversationEntry,
  selectSessionForCharacter,
  sortSessionsByPinned,
} from "../../src/modules/chat/model/chatSessionView.js";

function session(id, characterId, updatedAt) {
  return {
    id,
    character_id: characterId,
    character_name: characterId,
    updated_at: updatedAt,
  };
}

describe("conversation list entries", () => {
  it("shows the renamed card in an existing chat while retaining its speaker name", () => {
    const chat = { id: "chat-a", title: "旧卡名", character_id: "card-a", character_name: "旧卡名" };
    const characters = { items: [{ id: "card-a", name: "新卡名", persona: { assistant_name: "发言名" } }] };
    const displayed = applyLatestCharactersToSessions([chat], createCharacterLookup(characters));
    const active = normalizeChatItemCharacter(displayed[0]);

    expect(currentChatTitle(displayed, chat.id, active)).toBe("新卡名");
    expect(currentChatTitle([], chat.id, active)).toBe("新卡名");
    expect(active.assistant_name).toBe("发言名");
  });

  it("moves the latest chat below pinned entries while retaining the chosen pin order", () => {
    const allSessions = [
      session("pin-a", "character-pin-a", "2026-11-01T01:00:00Z"),
      session("chat-a", "character-a", "2026-11-05T03:00:00Z"),
      session("chat-b", "character-b", "2026-11-05T02:00:00Z"),
      session("pin-b", "character-pin-b", "2026-11-01T02:00:00Z"),
    ];
    const pins = ["pin-b", "pin-a"];
    expect(sortSessionsByPinned(allSessions, pins).map(item => item.id)).toEqual(["pin-b", "pin-a", "chat-a", "chat-b"]);
    const next = allSessions.map(item => item.id === "chat-b" ? { ...item, updated_at: "2026-11-06T03:00:00Z" } : item);
    expect(sortSessionsByPinned(next, pins).map(item => item.id)).toEqual(["pin-b", "pin-a", "chat-b", "chat-a"]);
    expect(allSessions[2].updated_at).toBe("2026-11-05T02:00:00Z");
  });

  it("prefers the chosen history over the newest record when reentering a character", () => {
    const allSessions = [
      session("newest-a", "character-a", "2026-09-19T03:00:00Z"),
      session("chosen-a", "character-a", "2026-09-19T01:00:00Z"),
      session("only-b", "character-b", "2026-09-19T02:00:00Z"),
    ];

    expect(selectSessionForCharacter(allSessions, "character-a", "chosen-a")?.id).toBe("chosen-a");
    expect(selectSessionForCharacter(allSessions, "character-b", "chosen-a")?.id).toBe("only-b");
    expect(selectSessionForCharacter(allSessions, "character-a", "deleted-a")?.id).toBe("newest-a");
  });

  it("keeps each character's chosen history in the collapsed message list", () => {
    const allSessions = [
      session("newest-a", "character-a", "2026-09-19T03:00:00Z"),
      session("chosen-a", "character-a", "2026-09-19T01:00:00Z"),
      session("active-b", "character-b", "2026-09-19T02:00:00Z"),
    ];
    const preferred = new Map([["character-a", "chosen-a"], ["character-b", "active-b"]]);
    expect(collapseSessionsByCharacter(sortSessionsByPinned(allSessions, []), "active-b", preferred)
      .map((item) => item.id)).toEqual(["chosen-a", "active-b"]);
  });

  it("hides the collapsed entry without deleting any conversation history", () => {
    const allSessions = [
      session("latest-session", "same-character", "2026-09-19T03:00:00Z"),
      session("older-session", "same-character", "2026-09-19T01:00:00Z"),
    ];

    for (const active of ["latest-session", "older-session"]) {
      const collapsed = collapseSessionsByCharacter(sortSessionsByPinned(allSessions, []), active);
      expect(collapsed.map((item) => item.id)).toEqual([active]);
      expect(filterHiddenConversationEntries(collapsed, ["same-character"])).toEqual([]);
      expect(filterHiddenConversationEntries(collapsed, ["latest-session"])).toEqual(collapsed);
    }
    expect(allSessions.map((item) => item.id)).toEqual(["latest-session", "older-session"]);
  });

  it("keeps unbound records separate from same-named characters and each other", () => {
    const unbound = ["role-a", "chat-b"].map((id) => ({ id, character_id: "", character_name: "同名" }));
    const bound = { id: "chat-a", character_id: "role-a", character_name: "同名" };
    const collapsed = collapseSessionsByCharacter([bound, ...unbound], "");
    expect(filterHiddenConversationEntries(collapsed, ["role-a"])).toEqual(unbound);
  });

  it("restores only the matching character entry", () => {
    const hidden = ["other-role", "active-role", "third-role"];

    expect(restoreConversationEntry(hidden, "active-role")).toEqual([
      "other-role",
      "third-role",
    ]);
    expect(restoreConversationEntry(hidden, "missing")).toEqual(hidden);
  });

  it("adds one normalized hidden entry without duplicates", () => {
    expect(hideConversationEntry([" existing ", "existing"], " next ")).toEqual([
      "next",
      "existing",
    ]);
    expect(hideConversationEntry(["existing"], "existing")).toEqual(["existing"]);
  });
});
