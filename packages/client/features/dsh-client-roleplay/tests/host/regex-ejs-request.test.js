import { runtimeContextsFor } from '../../../../../../tests/helpers/runtime-contexts.js'
import { describe, expect, it, vi } from 'vitest';
import { createSystemMessage, createUserMessage } from '@deepseek-ai/dsh-llm';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installConversationContext } from '../../src/host/conversation-context.mjs';
import { writeSessionSnapshot } from '../../src/host/session-snapshot.mjs';
import { renderRequestEjs } from '../../src/host/regex-ejs.mjs';
import { renderRegexEjs } from '@eleckoi/dsh-product-data/regex';

describe('regex EJS actual request computation', () => {
  it('preserves multi-megabyte EJS source and its entire evaluated request content', async () => {
    const text = 'Synthetic long literal '.repeat(100001) + 'tail-marker';
    const source = `<!-- eleckoi:regex-ejs:start --><%- ${JSON.stringify(text)} %><!-- eleckoi:regex-ejs:end -->`;
    const message = createUserMessage({ content: [{ type: 'text', text: source }], source: { kind: 'user' } });
    const output = await renderRequestEjs([message], { conversationId: 'synthetic-large-ejs' });
    expect(output[0].content[0].text).toBe(text);
    expect(output[0].id).toBe(message.id);
    expect(message.content[0].text).toBe(source);
  }, 30000);

  it.each([false, true])('dispatches evaluated EJS and falls back on template errors (failure: %s)', async broken => {
    const directory = mkdtempSync(join(tmpdir(), 'eleckoi-regex-ejs-'));
    let dispose;
    try {
      const sessionId = 'synthetic-session';
      const body = broken ? '<% throw new Error("Broken optional template") %>' : 'Score <%= await Promise.resolve(getvar("score") + {{dice}}) %>';
      const template = `Prefix. <!-- eleckoi:regex-ejs:start -->${body}<!-- eleckoi:regex-ejs:end --> Suffix.`;
      const contexts = runtimeContextsFor(sessionId, { conversationContext: { currentPromptText: template }, variables: { enabled: true, state: { score: 12 } } });
      writeSessionSnapshot(directory, sessionId, { conversationId: 'synthetic-chat', variablesEnabled: true });
      const original = createUserMessage({ content: [{ type: 'text', text: 'Synthetic original' }], source: { kind: 'user' } });
      const inert = '<!-- eleckoi:regex-ejs:start --><% throw new Error("Stored history is literal") %><!-- eleckoi:regex-ejs:end -->';
      const oldReasoning = { id: 'previous-reasoning', role: 'assistant', source: { kind: 'model', provider: 'synthetic',
        model: 'synthetic', replayState: { marker: 'adapter-only' } },
        content: [{ type: 'reasoning', text: inert }] };
      const toolResult = { id: 'previous-result', role: 'tool', source: { kind: 'tool', callId: 'old-call' }, toolCallId: 'old-call',
        content: [{ type: 'text', text: inert }] };
      const instructions = createSystemMessage(template, 'synthetic-instructions');
      const messages = [instructions, oldReasoning, toolResult, original];
      const session = { deriveMessages: () => messages };
      let captured;
      const scripts = { hasPromptTransforms: () => true, async transformPrompt(_id, json) {
        const drafts = JSON.parse(json);
        expect(drafts[0].content[0].text).toBe(template);
        expect(drafts.at(-1).content[0].text).toBe(template);
        expect(drafts[2].content[0].text).toBe(inert);
        expect(drafts[1].content).toEqual(oldReasoning.content);
        expect(drafts[1].source).not.toHaveProperty('replayState');
        for (const draft of [drafts[0], drafts.at(-1)]) draft.content[0].text = draft.content[0].text.replaceAll('{{dice}}', '4');
        return JSON.stringify(drafts);
      } };
      const warn = vi.fn();
      const agent = { id: sessionId, session, ctx: {
        eleckoiRuntimeContexts: contexts, on: () => () => {},
        logger: { warn },
        get: name => name === 'eleckoiAuthorScriptsApi' ? scripts : undefined,
        eleckoiInputContinuations: { stateOf: () => ({ inputs: [{ turn: 1, messageId: original.id }] }) }
      } };
      dispose = installConversationContext(agent, agent.ctx.eleckoiInputContinuations, directory, { capture: (_session, options) => { captured = options; } });
      const request = { sessionId, messages, signal: new AbortController().signal };
      const projected = await agent.projectModelRequest(request, { turn: 1, step: 1 });
      const sent = { ...request, messages: projected.messages };
      projected.onDispatch(sent);
      expect(sent.messages[0].content[0].text).toBe(broken ? 'Prefix.  Suffix.' : 'Prefix. Score 16 Suffix.');
      expect(sent.messages[1]).toBe(oldReasoning);
      expect(sent.messages[2]).toBe(toolResult);
      expect(sent.messages.at(-1).content[0].text).toBe(broken ? 'Synthetic original' : 'Prefix. Score 16 Suffix.');
      expect(warn).toHaveBeenCalledTimes(broken ? 2 : 0);
      expect(captured.messages).toBe(sent.messages);
      expect(original.content[0].text).toBe('Synthetic original');
    } finally { dispose?.(); rmSync(directory, { recursive: true, force: true }); }
  });
  it('evaluates text sent to the model without mutating Session messages or their IDs', async () => {
    const message = createUserMessage({ content: [{ type: 'text', text: '<!-- eleckoi:regex-ejs:start -->Score <%= await Promise.resolve(getvar("score")) %><!-- eleckoi:regex-ejs:end -->' }], source: { kind: 'user' } });
    const original = JSON.stringify(message);
    const output = await renderRequestEjs([message], { conversationId: 'synthetic-chat', variables: { score: 12 } });
    expect(output[0].id).toBe(message.id);
    expect(output[0].content[0].text).toBe('Score 12');
    expect(JSON.stringify(message)).toBe(original);
    expect(await renderRequestEjs(output, { conversationId: 'synthetic-chat' })).toEqual(output);
  });
  it('exposes no Node process, require or Host objects and reports missing snapshot or author errors', async () => {
    const input = { content: '<!-- eleckoi:regex-ejs:start --><%= typeof process %>:<%= typeof require %>:<%= typeof api %><!-- eleckoi:regex-ejs:end -->', rawContent: '', variables: null, surface: 'Prompt',
      message: { id: 'synthetic-message', conversationId: 'synthetic-chat', role: 'user', status: 'complete', content: '' } };
    expect(await renderRegexEjs(input)).toBe('undefined:undefined:undefined');
    await expect(renderRegexEjs({ ...input, content: '<!-- eleckoi:regex-ejs:start --><%= getvar("score", {defaults:0}) %><!-- eleckoi:regex-ejs:end -->' })).rejects.toThrow('快照');
    await expect(renderRegexEjs({ ...input, content: '<!-- eleckoi:regex-ejs:start --><%= getvar("score") %><!-- eleckoi:regex-ejs:end -->' })).rejects.toMatchObject({ code: 'eleckoi/data/shape-invalid', details: { what: '本次内容的变量快照' } });
    await expect(renderRegexEjs({ ...input, content: '<!-- eleckoi:regex-ejs:start --><% throw new Error("Synthetic request failure") %><!-- eleckoi:regex-ejs:end -->' })).rejects.toThrow('Synthetic request failure');
  });
  it('cancels an unfinished calculation and releases its worker without accepting a late result', async () => {
    const controller = new AbortController();
    const request = renderRegexEjs({ content: '<!-- eleckoi:regex-ejs:start --><% await new Promise(() => {}) %><!-- eleckoi:regex-ejs:end -->', rawContent: '', variables: null, surface: 'Prompt',
      message: { id: 'synthetic-message', conversationId: 'synthetic-chat', role: 'user', status: 'complete', content: '' } }, controller.signal);
    controller.abort(new Error('Synthetic cancellation'));
    await expect(request).rejects.toThrow('Synthetic cancellation');
  });
});
