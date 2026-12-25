import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import { initProfile } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { checkSessionLog, SessionId } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { Session } from '@deepseek-ai/dsh-session-store'
import { createAssistantMessage, createSystemMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { DshDesktopPluginHost, ELECKOI_DESKTOP_BUNDLES } from '@eleckoi/desktop-host'

const root = mkdtempSync(join(tmpdir(), 'eleckoi-dsh-regeneration-'))
const requests = []
const model = createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/v1/responses') {
    response.writeHead(404).end()
    return
  }
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  const index = requests.length
  const text = `<FINAL>Synthetic response ${index}</FINAL>`
  const item = { type: 'message', id: `message-${index}`, role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }] }
  const base = { id: `response-${index}`, model: 'example-current' }
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const event of [
    { type: 'response.created', response: { ...base, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.content_part.added', output_index: 0, content_index: 0, item_id: item.id, part: { type: 'output_text', text: '', annotations: [] } },
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: item.id, delta: text },
    { type: 'response.completed', response: { ...base, status: 'completed', output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
  ]) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  response.end()
})
await new Promise((done, fail) => model.once('error', fail).listen(0, '127.0.0.1', done))
const profile = join(root, 'home', 'profiles', 'desktop')
initProfile(profile, [...PROFILE_TEMPLATES.web.bundles, ...ELECKOI_DESKTOP_BUNDLES])
writeFileSync(join(profile, 'cordis.patch.yml'), JSON.stringify([
  { id: 'llm-pi-ai', config: { providers: {
    'synthetic-old': { api: 'openai-responses', baseURL: 'http://127.0.0.1:1/v1',
      apiKeyEnv: 'ELECKOI_SYNTHETIC_PROBE_KEY', models: [{ id: 'example-old', contextWindow: 131072, maxTokens: 8192 }] },
    'synthetic-current': { api: 'openai-responses', baseURL: `http://127.0.0.1:${model.address().port}/v1`,
      apiKeyEnv: 'ELECKOI_SYNTHETIC_PROBE_KEY', models: [{ id: 'example-current', contextWindow: 131072, maxTokens: 8192 }] },
  } } },
  { id: 'agent-default-model', config: { provider: 'synthetic-old', model: 'example-old' } },
]))
process.env.ELECKOI_SYNTHETIC_PROBE_KEY = 'synthetic-probe-key'
const options = {
  runtimeDataRoot: root, workspaceRoot: join(root, 'workspace'),
  productDatabasePath: join(root, 'product.sqlite'), productMediaRoot: join(root, 'media'),
  presetTemplatePath: resolve('apps/desktop/resources/dsh/agent-preset-template/agent.cordis.yml'),
  agentPatchPath: resolve('apps/desktop/resources/dsh/desktop-agent.patch.yml'), executablePath: process.execPath,
  onDiagnostic: chunk => process.stderr.write(chunk.replace(/([?&]token=)[^\s]+/g, '$1[omitted]')),
}
const hosts = []
async function connect() {
  const host = new DshDesktopPluginHost(options)
  hosts.push(host)
  const ready = await host.start()
  const handshake = await fetch(ready.url, { redirect: 'manual' })
  const cookie = handshake.headers.get('set-cookie')?.split(';', 1)[0]
  await handshake.body?.cancel()
  assert(cookie)
  return { host, async call(method, args) {
    const response = await fetch(new URL(`/api/${method}`, ready.url), {
      method: 'POST', headers: { cookie, origin: new URL(ready.url).origin,
        'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'synthetic-probe', method, payload: { args } }),
    })
    const result = (await response.json()).result
    if (!response.ok || result.ok === false) throw new Error(`${method}: ${JSON.stringify(result)}`)
    return result.value ?? result
  } }
}
async function waitForReply(client, id, text) {
  const deadline = Date.now() + 12_000
  let latest = []
  while (Date.now() < deadline) {
    const projection = await client.call('session/projections', { request: { sessionId: id } })
    const page = await client.call('session/events', { request: {
      address: { kind: 'session', sessionId: id }, throughSeq: projection.asOfSeq,
    } })
    const events = page.records.map(record => record.event)
    latest = events.slice(-8).map(({ type, data }) => ({ type, data: type === 'turn/end' || type === 'step/end' ? data : undefined }))
    const reply = events.find(event => event.type === 'assistant/message'
      && event.data.message.content.some(block => block.type === 'text' && block.text.includes(text)))
    if (reply && events.some(event => event.type === 'turn/end' && event.data.turn === reply.data.turn)) return { events, reply }
    await delay(100)
  }
  throw new Error(`The desktop Host did not settle ${text}; model requests=${requests.length}, events=${JSON.stringify(latest)}.`)
}
try {
  const first = await connect()
  const created = await first.call('eleckoiConversations/create', { input: { title: 'Synthetic chat' } })
  const id = created.conversation.id
  await first.host.close()
  const ctx = new Context()
  let userSeq
  try {
    await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
    await ctx.plugin(PersistedSessionData)
    const writer = await ctx.sessionPersistence.open(SessionId(id), 'write')
    try {
      const stored = await writer.read()
      const log = checkSessionLog(SessionId(id), writer.header, stored.events, writer.inheritedEventCount, 'snapshot')
      const session = Session.fromData(new ArraySessionData(log, ctx.sessionData), { mode: 'restore' })
      const from = stored.events.length
      session.append('turn/start', { turn: 1 })
      session.append('step/start', { turn: 1, step: 1 })
      session.append('system/message', { turn: 1, step: 1, message: createSystemMessage('Synthetic system') }, { surfaceOp: 'append' })
      userSeq = session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Synthetic input' }],
        source: { kind: 'user' } }), { surfaceOp: 'append' }).seq
      session.append('assistant/message', { turn: 1, step: 1, stream: [], message: createAssistantMessage({
        content: [{ type: 'text', text: 'Synthetic reply' }], source: { provider: 'synthetic-old', model: 'example-old' },
      }) }, { surfaceOp: 'append' })
      session.append('step/end', { turn: 1, step: 1 })
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      await writer.append(session.snapshotEvents().slice(from))
      await writer.flush()
    } finally { await writer.close() }
  } finally { await ctx.fiber.dispose() }
  const patch = JSON.parse(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8'))
  delete patch[0].config.providers['synthetic-old']
  patch[1].config = { provider: 'synthetic-current', model: 'example-current' }
  writeFileSync(join(profile, 'cordis.patch.yml'), JSON.stringify(patch))
  const second = await connect()
  const selection = { provider: 'synthetic-current', model: 'example-current' }
  await second.call('eleckoiConversationModels/select', { conversationId: id, selection })
  const regenerated = await second.call('eleckoiConversations/regenerateMessage', { conversationId: id,
    eventSeq: userSeq, requestId: 'synthetic-regeneration' })
  const current = await second.call('eleckoiConversationModels/current', { conversationId: id })
  assert.deepEqual(current, selection)
  const snapshot = JSON.parse(readFileSync(join(root, 'session-snapshots', `${id}.json`), 'utf8'))
  assert.equal(snapshot.model.provider, selection.provider)
  assert.equal(snapshot.model.model, selection.model)
  assert.equal(snapshot.runtimeThreadId, id)
  assert.equal((await second.call('eleckoiConversations/startRegeneration', { conversationId: id,
    requestId: 'synthetic-regeneration', cancelled: false })).accepted, true)
  const { events, reply } = await waitForReply(second, id, 'Synthetic response 1')
  await second.call('eleckoiConversations/waitForGeneration', { conversationId: id, operationId: regenerated.operationId })
  const inputs = events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user')
  assert.deepEqual(inputs.map(event => event.seq), [userSeq])
  const deleted = await second.call('eleckoiConversations/deleteMessagesFrom', { conversationId: id,
    eventSeq: reply.seq, role: 'assistant' })
  assert.equal(deleted.deletedMessageCount, 1)
  const nextText = 'Synthetic input after deletion'
  const next = await second.call('eleckoiConversations/preparePrompt', { conversationId: id, text: nextText })
  await second.call('session/prompt', { request: { requestId: 'synthetic-next-input', sessionId: id,
    mode: 'queue', content: [{ type: 'text', text: nextText }] } })
  const afterDelete = await waitForReply(second, id, 'Synthetic response 2')
  await second.call('eleckoiConversations/waitForGeneration', { conversationId: id, operationId: next.operationId })
  assert.equal(afterDelete.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length, 2)
  assert(!afterDelete.events.some(event => event.type === 'assistant/message' && event.data.message.content.some(block => block.text?.includes('Synthetic response 1'))))
  assert(requests.length >= 2)
  for (const request of requests) {
    const tools = request.tools.map(tool => tool.name)
    assert(tools.includes('eleckoi_roleplay_reply'))
    assert(!tools.includes('cua_run_code'), 'Default character chats should not receive desktop computer use')
  }
  await second.call('eleckoiConversations/delete', { conversationId: id })
  await assert.rejects(second.call('eleckoiConversations/details', { conversationId: id }))
  process.stdout.write('DSH Host passed old chat reopen, model preservation, regeneration, reply deletion, next send and conversation deletion.\n')
} finally {
  await Promise.all(hosts.map(host => host.close()))
  await new Promise(done => model.close(done))
  delete process.env.ELECKOI_SYNTHETIC_PROBE_KEY
  const absolute = resolve(root)
  if (!absolute.startsWith(resolve(tmpdir()) + sep) || !basename(absolute).startsWith('eleckoi-dsh-regeneration-')) {
    throw new Error('Refusing to remove an unexpected probe directory')
  }
  rmSync(absolute, { recursive: true, force: true })
}
