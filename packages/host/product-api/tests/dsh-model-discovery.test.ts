import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { discoverDraftModels, readModelApiKey } from '@eleckoi/dsh-product-api'

describe('DSH model connection probe', () => {
  it('reveals only the saved credential belonging to an existing visible configuration', async () => {
    const resolve = vi.fn(async () => ({ value: 'synthetic-stored-value' }));
    const owner = { settings: { describe: () => [
      { ns: 'eleckoi-client-models', value: { entries: {
        'config-test': { credentialRef: 'SYNTHETIC_REF' }, hidden: { hidden: true, credentialRef: 'HIDDEN_REF' },
      } } },
      { ns: 'llm-pi-ai', value: { providers: { profile: { apiKeyEnv: 'PROFILE_REF' } } } },
      { ns: 'llm-deepseek', value: { apiKeyEnv: 'DEDICATED_REF' } },
    ] }, credentials: { resolve } } as unknown as Context;
    for (const [id, ref] of [['config-test', 'SYNTHETIC_REF'], ['profile', 'PROFILE_REF'], ['deepseek-official', 'DEDICATED_REF']]) {
      await expect(readModelApiKey(owner, id!)).resolves.toBe('synthetic-stored-value');
      expect(resolve).toHaveBeenLastCalledWith(ref);
    }
    for (const id of ['hidden', 'unknown']) await expect(readModelApiKey(owner, id)).rejects.toThrow('模型配置不存在');
    expect(resolve).toHaveBeenCalledTimes(3);
    resolve.mockResolvedValueOnce(undefined as never);
    await expect(readModelApiKey(owner, 'config-test')).rejects.toThrow('没有已保存');
  });
  it('requires credentials and reads the bundled DeepSeek directory for a custom address without writing settings', async () => {
    const mutate = vi.fn()
    const set = vi.fn()
    const owner = { settings: { describe: () => [{ ns: 'llm-deepseek', value: { thinking: 'disabled', models: [] } }], mutate },
      credentials: { resolve: async () => undefined, set } } as unknown as Context
    await expect(discoverDraftModels(owner, { configId: 'deepseek-official', api: 'deepseek_messages', baseURL: 'http://127.0.0.1:1' })).rejects.toThrow('先配置 DeepSeek API Key')
    const models = await discoverDraftModels(owner, { configId: 'deepseek-official', api: 'deepseek_messages', baseURL: 'http://127.0.0.1:1', apiKey: 'synthetic-directory-key' })
    expect(models.length).toBeGreaterThan(0)
    expect(models.every(model => model.contextWindow && model.maxTokens)).toBe(true)
    expect(set).not.toHaveBeenCalled()
    expect(mutate).not.toHaveBeenCalled()
  })

  it.each([true, false])('reads the online DeepSeek directory with the draft credential (typed key: %s)', async typed => {
    const fetchListing = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe('https://api.deepseek.com/models')
      return Response.json({ data: [{ id: 'deepseek-flash', name: 'Listed Flash',
        api_capabilities: { anthropic_messages: {} }, context_window: 96000, max_output_tokens: 8000 }] })
    })
    vi.stubGlobal('fetch', fetchListing)
    const mutate = vi.fn()
    const set = vi.fn()
    const resolve = vi.fn(async () => ({ value: 'synthetic-saved-key' }))
    const owner = { settings: { describe: () => [{ ns: 'llm-deepseek', value: { apiKeyEnv: 'DEDICATED_REF' } }], mutate },
      credentials: { resolve, set } } as unknown as Context
    try {
      await expect(discoverDraftModels(owner, { configId: 'deepseek-official', builtinProvider: 'deepseek-official',
        api: 'deepseek_messages', baseURL: 'https://api.deepseek.com/anthropic', ...(typed ? { apiKey: 'synthetic-draft-key' } : {}) }))
        .resolves.toMatchObject([{ id: 'deepseek-flash', name: 'Listed Flash', contextWindow: 96000, maxTokens: 8000 }])
      expect(fetchListing).toHaveBeenCalledExactlyOnceWith('https://api.deepseek.com/models', expect.objectContaining({
        headers: expect.objectContaining({ 'x-api-key': typed ? 'synthetic-draft-key' : 'synthetic-saved-key' }),
      }))
      if (typed) expect(resolve).not.toHaveBeenCalled()
      else expect(resolve).toHaveBeenCalledExactlyOnceWith('DEDICATED_REF')
      expect(set).not.toHaveBeenCalled()
      expect(mutate).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([true, false])('discovers with draft endpoint, headers and credential isolation (typed key: %s)', async typed => {
    const requests: any[] = []
    const server = createServer((request, response) => {
      requests.push({ path: request.url, headers: request.headers })
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ data: [{ id: 'example-discovered-model' }] }))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const mutate = vi.fn()
    const set = vi.fn()
    const resolveKey = vi.fn(async () => ({ value: 'synthetic-stored-value' }))
    const owner = { settings: { describe: () => [{ ns: 'eleckoi-client-models', value: { entries: { 'config-test': { credentialRef: 'SYNTHETIC_REF' } } } }], mutate },
      credentials: { resolve: resolveKey, set } } as unknown as Context
    try {
      const models = await discoverDraftModels(owner, { configId: 'config-test', api: 'openai-completions',
        baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        ...(typed ? { apiKey: 'synthetic-draft-value' } : {}), headers: { 'x-model-probe': 'synthetic-header' } })
      expect(models).toEqual([{ id: 'example-discovered-model', name: 'example-discovered-model' }])
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ path: '/v1/models', headers: {
        authorization: `Bearer ${typed ? 'synthetic-draft-value' : 'synthetic-stored-value'}`, 'x-model-probe': 'synthetic-header' } })
      expect(set).not.toHaveBeenCalled()
      expect(mutate).not.toHaveBeenCalled()
      if (typed) expect(resolveKey).not.toHaveBeenCalled()
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  }, 15_000)


})
