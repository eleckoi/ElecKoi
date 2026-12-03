// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MessageBubble } from "../helpers/officialMarkdown.jsx";

globalThis.React = React;

const message = {
  id: "message-1",
  role: "assistant",
  content: "回复正文",
  created_at: "2026-08-01T05:05:00+08:00",
};

describe("roleplay message metadata", () => {
  it.each([['roleplay', '复制'], ['agent', '编辑']])('puts Branch beside the requested action in %s layout', async (layoutMode, adjacent) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const response = { ...message, branchEventSeq: 12 };
    const onBranch = vi.fn();
    const render = props => act(() => root.render(<MessageBubble message={response} layoutMode={layoutMode} onBranch={onBranch} {...props} />));
    const action = label => container.querySelector(`button[aria-label="${label}"]`);
    try {
      await render();
      if (layoutMode === 'roleplay') {
        expect(action('在新对话中分支')).toBeNull();
        await act(() => action('更多').click());
        expect(action(adjacent).nextElementSibling).toBe(action('在新对话中分支'));
      } else expect(action(adjacent).previousElementSibling).toBe(action('在新对话中分支'));
      await act(() => action('在新对话中分支').click());
      expect(onBranch).toHaveBeenCalledExactlyOnceWith(response);
      await render({ branchDisabled: true });
      expect(action('在新对话中分支').disabled).toBe(true);
      await render({ message: { ...response, pending: true } });
      expect(action('在新对话中分支')).toBeNull();
    } finally {
      await act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("places completed turn usage before edit in the agent toolbar", () => {
    const response = { ...message, turnUsage: { uncachedInputTokens: 100, outputTokens: 20, totalTokens: 170 } };
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { message: response, layoutMode: "agent" }));
    expect(html).toContain('aria-label="用量 170 tok"');
    expect(html.indexOf('aria-label="用量 170 tok"')).toBeLessThan(html.indexOf('aria-label="编辑"'));
    const user = renderToStaticMarkup(React.createElement(MessageBubble, {
      message: { ...response, role: "user" }, layoutMode: "agent",
    }));
    expect(user).not.toContain('aria-label="用量 170 tok"');
  });

  it("shows timestamp beside the name and floor below the avatar only in roleplay", () => {
    const roleplay = renderToStaticMarkup(React.createElement(MessageBubble, {
      message, name: "角色甲", layoutMode: "roleplay", floorNumber: 4,
    }));
    expect(roleplay).toContain('class="message-author-line"');
    expect(roleplay).toContain('class="message-timestamp"');
    expect(roleplay).toContain('class="message-floor"');
    expect(roleplay).toContain("#4");
    expect(roleplay).toContain('dateTime="2026-08-01T05:05:00+08:00"');

    const agent = renderToStaticMarkup(React.createElement(MessageBubble, {
      message, name: "角色甲", layoutMode: "agent", floorNumber: 4,
    }));
    expect(agent).not.toContain('class="message-timestamp"');
    expect(agent).not.toContain('class="message-floor"');
  });

  it("respects both switches and ignores invalid timestamps", () => {
    const hidden = renderToStaticMarkup(React.createElement(MessageBubble, {
      message, floorNumber: 4, showRoleplayTimestamp: false, showRoleplayFloor: false,
    }));
    expect(hidden).not.toContain('class="message-timestamp"');
    expect(hidden).not.toContain('class="message-floor"');

    const invalid = renderToStaticMarkup(React.createElement(MessageBubble, {
      message: { ...message, created_at: "invalid" }, floorNumber: 4,
    }));
    expect(invalid).not.toContain('class="message-timestamp"');
    expect(invalid).toContain('class="message-floor"');
  });
});
