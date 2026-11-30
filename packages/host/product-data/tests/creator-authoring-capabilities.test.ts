import { characterExportRoot } from './helpers/characterExportRoot'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import productDataPlugin from '@eleckoi/dsh-product-data'
import { creatorCapabilities, creatorToolsets } from '../src/domain/creatorStudio/capabilities'
import { emptyEntry } from '../src/domain/settingLibraries'
import { VARIABLE_INITIALIZATION_OBJECT_ID } from '../../../shared/src/contracts/variables/schemas'

type RegexRule = Parameters<Context['eleckoiProductData']['testRegexRule']>[1]

const cleanups: Array<() => void | Promise<void>> = []
const example = (text: string, expectedOutput: string) => ({ text, expectedOutput, target: 'AiOutput', surface: 'Display' })
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); vi.unstubAllEnvs() })
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'eleckoi-creator-authoring-'))
  cleanups.push(() => { const child = relative(tmpdir(), root); if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error('Unexpected cleanup path'); rmSync(root, { recursive: true, force: true }) })
  vi.stubEnv('ELECKOI_DATABASE_PATH', join(root, 'product.sqlite')); vi.stubEnv('ELECKOI_MEDIA_ROOT', join(root, 'media'))
  const ctx = new Context(); cleanups.push(() => ctx.fiber.dispose()); await ctx.plugin(productDataPlugin)
  const data = ctx.eleckoiProductData, characterId = 'synthetic-authoring-character'
  data.createCharacter({ id: characterId, name: '合成编辑目标' })
  data.createCharacter({ id: 'synthetic-other-character', name: '合成其他目标' })
  data.saveSettingLibrary(characterId, data.readSettingLibrary(characterId))
  const operations = creatorCapabilities(data)
  const call = (id: string, input: unknown = {}) => operations.find(item => item.id === id)!.execute(characterId, input) as any
  const saveOpenings = (patch: Record<string, unknown>) => {
    const { characterId: _id, ...current } = call('character.read_openings')
    return call('character.save_openings', { ...current, ...patch })
  }
  return { ctx, data, call, operations, characterId, saveOpenings }
}

describe('Creator authoring matches the native setting, schema, script and regex contracts', { timeout: 30_000 }, () => {
  it('refreshes existing conversations when the card name changes independently of the speaker name', async () => {
    const { data, characterId } = await fixture()
    const persona = { assistant_name: '发言名', assistant_avatar: '', assistant_square: '', assistant_cover: '' }
    const cards = data.updateCharacter({ id: characterId, name: '旧卡名', persona })
    const card = cards.items.find(item => item.id === characterId)!
    const { conversation } = data.createConversation({ title: '聊天存档', metadata: { characterId, characterPersona: persona } })
    data.updateCharacter({ ...card, name: '新卡名' })

    expect(data.readConversationDetails(conversation.id)).toMatchObject({ conversation: { title: '聊天存档' },
      metadata: { characterName: '新卡名', characterPersona: { assistant_name: '发言名' } } })
    expect(data.readConversationCatalog().find(chat => chat.id === conversation.id)?.metadata.characterName).toBe('新卡名')
  })

  it('edits character positions and complete setting versions with a role-bound revision and preserves other scopes', async () => {
    const f = await fixture(), body = 'Synthetic retained long setting 𠮷\n'.repeat(3000)
    const entry = f.call('settings.create', { title: 'Synthetic positioned entry', content: body, order: 8 })
    expect(entry.order).toBe(8)
    const other = f.data.saveSettingLibrary('synthetic-other-character', f.data.readSettingLibrary('synthetic-other-character'))
    const global = f.data.readGlobalSettingLibraries(), presetId = f.data.readAgentPresetCatalog().activePresetIds.roleplay
    const preset = f.data.readAgentPreset(presetId), read = f.call('settings.read_library')
    expect(read.source).toEqual({ scope: 'character', characterId: f.characterId })
    expect(read.library).not.toHaveProperty('characterId')
    const position = { id: 'synthetic-position', name: 'Synthetic custom anchor', anchor: 'insert_point_2', side: 'after_setting_position', order: 2, createdAt: '', updatedAt: '' }
    const inactive = { ...read.library.versions[0], id: 'synthetic-other-version', name: 'Synthetic preserved version' }
    const saved = f.call('settings.save_library', { expectedLibraryRevision: read.libraryRevision, library: { ...read.library,
      promptPositions: [position], entries: [{ ...entry, triggerMode: 'always', position: position.anchor, promptPositionId: position.id, insertRole: 'assistant' }],
      versions: [...read.library.versions, inactive] } })
    expect(saved.library.promptPositions).toEqual([position])
    expect(saved.library.entries[0]).toMatchObject({ content: body, triggerMode: 'always', promptPositionId: position.id, insertRole: 'assistant' })
    expect(saved.library.versions.find((item: any) => item.id === inactive.id)).toEqual(inactive)
    expect(() => f.call('settings.save_library', { expectedLibraryRevision: read.libraryRevision, library: read.library })).toThrow('重新读取')
    const rejected = (library: object) => f.call('settings.save_library', { expectedLibraryRevision: saved.libraryRevision, library })
    expect(() => rejected({ ...saved.library, activeVersionId: 'missing' })).toThrow()
    expect(() => rejected({ ...saved.library, versions: [...saved.library.versions, inactive] })).toThrow()
    expect(() => rejected({ ...saved.library, promptPositions: [] })).toThrow()
    expect(() => rejected({ ...saved.library, characterId: 'synthetic-other-character' })).toThrow()
    expect(() => rejected({ ...saved.library, promptPositions: [{ ...position, anchor: 'instructions' }] })).toThrow()
    expect(() => f.call('settings.update', { id: entry.id, changes: { promptPositionId: 'synthetic-foreign-position' } })).toThrow()
    expect(f.call('settings.read_library')).toEqual(saved)
    const selected = saved.library.versions.find((item: any) => item.id === inactive.id)
    const { id: selectedId, createdAt: _created, updatedAt: _updated, ...selectedContent } = selected
    const switched = f.call('settings.save_library', { expectedLibraryRevision: saved.libraryRevision,
      library: { ...saved.library, ...selectedContent, activeVersionId: selectedId, versions: saved.library.versions } })
    expect(switched.library.entries[0].content).toBe(body)
    expect(switched.library.promptPositions).toEqual([])
    expect(f.data.readSettingLibrary('synthetic-other-character')).toEqual(other)
    expect(f.data.readGlobalSettingLibraries()).toEqual(global)
    expect(f.data.readAgentPreset(presetId)).toEqual(preset)
    await f.ctx.fiber.dispose()
    const reopened = new Context(); cleanups.push(() => reopened.fiber.dispose()); await reopened.plugin(productDataPlugin)
    expect(reopened.eleckoiProductData.readSettingLibrary(f.characterId)).toEqual({ ...switched.library, characterId: f.characterId })
  })

  it('saves a previously uninitialized role library and rejects a snapshot from another role', async () => {
    const f = await fixture(), read = f.operations.find(item => item.id === 'settings.read_library')!, save = f.operations.find(item => item.id === 'settings.save_library')!
    const first = read.execute('synthetic-other-character', {}) as any, again = read.execute('synthetic-other-character', {}) as any
    expect(first.libraryRevision).toBe(again.libraryRevision)
    expect(() => save.execute(f.characterId, { expectedLibraryRevision: first.libraryRevision, library: first.library })).toThrow('重新读取')
    const saved = save.execute('synthetic-other-character', { expectedLibraryRevision: first.libraryRevision, library: { ...first.library, name: 'Synthetic empty version' } }) as any
    expect(saved.library.name).toBe('Synthetic empty version')
    expect(saved.libraryRevision).not.toBe(first.libraryRevision)
  })

  it('preserves compatible script format while updating settings, export flags, buttons and folder membership', async () => {
    const f = await fixture(), id = 'synthetic-compatible'
    const created = f.call('scripts.create', { expectedRevision: 0, name: 'Synthetic native', content: 'export default () => {}' }).item
    const { runtime: _runtime, ...compatible } = created
    f.data.saveScriptLibrary({ ...f.data.readScriptLibrary('character', f.characterId), trees: [{ ...compatible, id, content: 'console.log("Synthetic compatible source")',
      export_with: { data: false, button: false }, button: { enabled: false, buttons: [{ name: 'Synthetic action', visible: false }] } }] })
    const write = (operation: string, input: object) => f.call(`scripts.${operation}`, { expectedRevision: f.call('scripts.list').revision, ...input })
    const updated = write('update', { id, changes: { content: 'console.log("Synthetic saved compatible tail")', data: { count: 2 }, info: 'Synthetic information', enabled: true } })
    expect(updated.item).not.toHaveProperty('runtime')
    expect(updated.item).toMatchObject({ data: { count: 2 }, info: 'Synthetic information', enabled: true, export_with: { data: false, button: false }, button: { enabled: false } })
    const folder = write('create_folder', { name: 'Synthetic destination' }).item
    write('update_folder', { id: folder.id, changes: { icon: 'synthetic-icon', color: '#123456', enabled: false } })
    write('move', { id, folderId: folder.id })
    expect(f.call('scripts.read', { id: folder.id }).item.scripts[0]).toEqual(updated.item)
    write('update', { id, changes: { export_with: { data: true, button: false }, button: { enabled: true, buttons: [{ name: 'Synthetic renamed action', visible: true }] } } })
    const before = f.data.readScriptLibrary('character', f.characterId)
    expect(() => write('move', { id, folderId: 'synthetic-other-library-folder' })).toThrow()
    expect(() => write('move', { id, folderId: '', index: 0 })).toThrow()
    expect(f.data.readScriptLibrary('character', f.characterId)).toEqual(before)
    expect(f.call('scripts.read', { id }).item).toMatchObject({ export_with: { data: true, button: false }, button: { enabled: true, buttons: [{ name: 'Synthetic renamed action', visible: true }] } })
  })

  it.each(['scripts', 'regex'])('manages character %s versions through explicit configuration objects', async kind => {
    const f = await fixture(), read = f.call('editorVersions.read', { kind, target: { scope: 'character' } })
    expect(read.library.ownerId).toBe(f.characterId)
    const current = read.library.versions[0], inactive = { ...current, id: 'synthetic-inactive-library', name: 'Synthetic additional version' }
    const saved = await f.call('editorVersions.save', { kind, documents: [read.document], versions: [{ ...read.library, versions: [current, inactive] }] })
    expect(saved.versions[0].versions.find((version: any) => version.id === inactive.id)).toEqual(inactive)
    expect(saved.documents[0]).toMatchObject(kind === 'scripts' ? { scope: 'character', ownerId: f.characterId } : { target: { scope: 'character', ownerId: f.characterId } })
    await expect(Promise.resolve().then(() => f.call('editorVersions.save', { kind, documents: [read.document], versions: [read.library] }))).rejects.toThrow('更新')
  })

  it.each([
    ['scripts', 'character'], ['scripts', 'global'], ['regex', 'global'],
  ])('creates and switches %s versions in the %s library', async (kind, scope) => {
    const f = await fixture(), target = { scope }
    const useGlobalScriptsWithoutRole = kind === 'scripts' && scope === 'global'
    const call = useGlobalScriptsWithoutRole
      ? (id: string, input: object) => f.operations.find(operation => operation.id === id)!.execute('', input) as any
      : f.call
    const read = call('editorVersions.read', { kind, target })
    const current = read.library.versions[0]
    const marker = kind === 'scripts' ? '合成版本脚本' : '合成版本正则'
    const content = kind === 'scripts'
      ? { enabled: true, trees: [], variables: { marker }, files: [] }
      : { enabled: false, rules: [] }
    const alternate = { id: 'synthetic-alternate-version', name: marker, content: JSON.stringify(content) }
    const created = await call('editorVersions.save', { kind, documents: [read.document],
      versions: [{ ...read.library, versions: [current, alternate] }] })
    expect(created.versions[0].versions).toContainEqual(alternate)
    const document = kind === 'scripts'
      ? { ...created.documents[0], enabled: content.enabled, variables: { marker } }
      : { ...created.documents[0], globalEnabled: content.enabled }
    await call('editorVersions.save', { kind, documents: [document],
      versions: [{ ...created.versions[0], activeVersionId: alternate.id }] })
    const switched = call('editorVersions.read', { kind, target })
    expect(switched.library).toMatchObject({ activeVersionId: alternate.id, versions: [current, { id: alternate.id, name: marker }] })
    expect(JSON.parse(switched.library.versions[1].content)).toEqual(content)
    expect(call(`${kind}.list`, { target })).toMatchObject(kind === 'scripts'
      ? { enabled: true, variables: { marker } } : { enabled: false, rules: [] })
    if (kind === 'regex') {
      const withoutRole = f.operations.find(operation => operation.id === 'editorVersions.read')!.execute('', { kind, target }) as any
      expect(withoutRole).toMatchObject({ library: { activeVersionId: alternate.id }, document: null })
    }
  })

  it('offers only character and global configuration contracts while keeping manual preset data unchanged', async () => {
    const f = await fixture(), presetId = f.data.readAgentPresetCatalog().activePresetIds.roleplay, target = { scope: 'preset', presetId }
    const before = f.data.readAgentPreset(presetId)
    expect(creatorToolsets.some(item => String(item.id) === 'presetScripts')).toBe(false)
    expect(f.operations.some(item => item.id.startsWith('presetScripts.'))).toBe(false)
    for (const domain of ['regex', 'scripts']) {
      expect(() => f.call(`${domain}.list`, { target })).toThrow()
      expect(() => f.call(`${domain}.configure`, { target, expectedRevision: 0, enabled: false, changes: { enabled: false } })).toThrow()
      expect(() => f.call('editorVersions.read', { kind: domain, target })).toThrow()
      const document = domain === 'regex' ? f.data.readRegexEditor({ scope: 'preset', ownerId: presetId }) : f.data.readScriptLibrary('preset', presetId)
      expect(() => f.call('editorVersions.save', { kind: domain, documents: [document], versions: [] })).toThrow()
      const versions = f.data.readEditorLibraryVersions({ kind: domain as 'regex' | 'scripts', scope: 'preset', ownerId: presetId })
      expect(() => f.call('editorVersions.save', { kind: domain, documents: [], versions: [versions] })).toThrow()
    }
    const document = f.data.readRegexEditor({ scope: 'character', ownerId: f.characterId })
    await expect(f.call('editorVersions.save', { kind: 'regex', documents: [{ ...document, agentPresetEnabled: false }], versions: [] })).rejects.toThrow('其他归属')
    expect(f.data.readAgentPreset(presetId)).toEqual(before)
  })
  it('reads disabled global setting originals without a character and resolves duplicate entry identities by library', async () => {
    const f = await fixture(), entry = f.call('settings.create', { title: 'Synthetic shared title', content: '<%= getvar("score") %>', contentMode: 'ejs', enabled: false })
    const globals = f.data.saveGlobalSettingLibraries({ revision: 0, libraries: ['first', 'second'].map((id, index) => ({
      id, name: `Synthetic ${id} library`, enabled: false, entries: [{ ...entry, content: `${entry.content}\nSynthetic tail ${index}` }],
      groups: [], promptPositions: [], listAllExpanded: false, expandedGroupIds: [], createdAt: '', updatedAt: '',
    })) })
    const read = (id: string, input: unknown) => f.operations.find(operation => operation.id === id)!.execute('', input) as any
    expect(read('settings.list', { target: { scope: 'global' } }).libraries.map((library: { id: string }) => library.id)).toEqual(['first', 'second'])
    const target = { scope: 'global', libraryId: 'second' }
    expect(read('settings.list', { target }).libraries).toHaveLength(1)
    expect(read('settings.list', { target }).libraries[0].entries[0]).not.toHaveProperty('content')
    expect(read('settings.read', { target, id: entry.id })).toEqual({ ...globals.libraries[1]!.entries[0], revision: globals.revision,
      source: { scope: 'global', libraryId: 'second', libraryName: 'Synthetic second library', libraryEnabled: false } })
    expect(read('settings.read_many', { target, ids: [entry.id] })).toEqual({ entries: globals.libraries[1]!.entries, revision: globals.revision,
      source: { scope: 'global', libraryId: 'second', libraryName: 'Synthetic second library', libraryEnabled: false } })
    expect(f.call('settings.read', { id: entry.id }).content).toBe(entry.content)
    for (const [operation, input] of [
      ['settings.list', {}], ['settings.read', { id: entry.id }],
      ['settings.read', { target: { scope: 'global' }, id: entry.id }],
      ['settings.read', { target: { scope: 'global', libraryId: 'missing' }, id: entry.id }],
      ['settings.read', { target, id: 'missing' }],
      ['settings.read_many', { target, ids: [entry.id, 'missing'] }],
      ['settings.read', { target: { scope: 'character', libraryId: 'first' }, id: entry.id }],
      ['settings.update', { target, id: entry.id, changes: { content: 'Unexpected write' } }],
    ] as const) expect(() => read(operation, input)).toThrow()
    expect(f.data.readGlobalSettingLibraries()).toEqual(globals)
    await f.ctx.fiber.dispose()
    const reopened = new Context(); cleanups.push(() => reopened.fiber.dispose()); await reopened.plugin(productDataPlugin)
    const operation = creatorCapabilities(reopened.eleckoiProductData).find(item => item.id === 'settings.read')!
    expect((operation.execute('', { target, id: entry.id }) as any).content).toBe(globals.libraries[1]!.entries[0]!.content)
  })

  it('reads complete regex and script sources from explicit scopes and rejects stale or ambiguous targets', async () => {
    const f = await fixture(), presetId = f.data.readAgentPresetCatalog().activePresetIds.roleplay
    const created = f.call('scripts.create', { expectedRevision: 0, name: 'Synthetic source', content: 'export default () => { /* Synthetic source tail */ }' }).item
    const regex = (await f.call('regex.create', { expectedRevision: f.call('regex.list').revision,
      tests: [example('TOKEN', 'Synthetic character replacement')], rule: {
      name: 'Synthetic rule', pattern: 'TOKEN', replacement: 'Synthetic character replacement', targets: ['AiOutput'], enabled: false,
      displayOnly: true, promptOnly: false, runOnEdit: false, order: 0,
    } })).rule
    const globalRules = [{ ...regex, id: 'synthetic-global-rule', replacement: 'Synthetic global replacement' }]
    f.data.saveRegexEditor({ ...f.data.readRegexEditor({ scope: 'character', ownerId: f.characterId }), globalEnabled: false, globalRules })
    const presetRules = [{ ...regex, id: 'synthetic-preset-rule', replacement: 'Synthetic preset replacement' }]
    f.data.saveRegexEditor({ ...f.data.readRegexEditor({ scope: 'preset', ownerId: presetId }), agentPresetEnabled: false, agentPresetRules: presetRules })
    const read = (id: string, target: object, input: object = {}) => f.operations.find(operation => operation.id === id)!.execute('', { ...input, target }) as any
    for (const target of [{ scope: 'global' } as const]) {
      const ownerId = ''
      const source = { ...created, content: `export default () => { /* Synthetic ${target.scope} source tail */ }` }
      f.data.saveScriptLibrary({ ...f.data.readScriptLibrary(target.scope, ownerId), enabled: false, trees: [source], variables: { synthetic: target.scope } })
      const scripts = read('scripts.list', target)
      expect(scripts).toMatchObject({ scope: target.scope, ownerId, enabled: false, variables: { synthetic: target.scope } })
      expect(scripts.items[0]).not.toHaveProperty('content')
      expect(read('scripts.read', target, { id: source.id }).item).toEqual(source)
      const rules = target.scope === 'global' ? globalRules : presetRules
      expect(read('regex.list', target)).toMatchObject({ scope: target.scope, ownerId, enabled: false, rules })
      expect(read('regex.read', target, { id: rules[0]!.id }).rule).toEqual(rules[0])
      expect(() => read('scripts.update', target, { id: source.id, expectedRevision: scripts.revision - 1, changes: { enabled: true } })).toThrow()
      await expect(read('regex.update', target, { id: rules[0]!.id, expectedRevision: read('regex.list', target).revision - 1, changes: { enabled: true } })).rejects.toThrow()
    }
    expect(f.call('scripts.read', { id: created.id }).item).toEqual(created)
    expect(f.call('regex.read', { id: regex.id }).rule).toEqual(regex)
    for (const operation of ['scripts.list', 'scripts.read', 'regex.list', 'regex.read']) {
      const input = operation.endsWith('.read') ? { id: created.id } : {}
      expect(() => read(operation, { scope: 'character', ownerId: 'synthetic-other-character' }, input)).toThrow()
      expect(() => read(operation, { scope: 'preset' }, input)).toThrow()
      expect(() => read(operation, { scope: 'preset', presetId }, input)).toThrow()
      expect(() => read(operation, { scope: 'global', presetId }, input)).toThrow()
    }
  })

  it('replaces one chapter literally while retaining surrounding text, metadata, other entries and inactive versions across reopen', async () => {
    const f = await fixture()
    const prefix = '第一幕：原样保留𠮷。\r\n'.repeat(2000), suffix = '\r\n第五幕：仍然保留𠮷。'.repeat(2000)
    const old_string = '第四幕\r\n旧段落：$& 与 $1 按文字处理。', new_string = '第四幕\r\n新段落：$& $$ $1 𠮷。'
    const entry = f.call('settings.create', { title: 'Synthetic long story', content: prefix + old_string + suffix, agentReadStrategy: 'keyword', keywords: ['retained'], enabled: false })
    f.call('settings.create', { title: 'Synthetic untouched', content: 'Other entry remains unchanged' })
    const library = f.data.readSettingLibrary(f.characterId)
    f.data.saveSettingLibrary(f.characterId, { ...library, versions: [...library.versions, { ...library.versions[0]!, id: 'synthetic-inactive-version', name: 'Synthetic untouched version' }] })
    const before = f.data.readSettingLibrary(f.characterId), other = f.data.saveSettingLibrary('synthetic-other-character', f.data.readSettingLibrary('synthetic-other-character'))
    expect(f.call('settings.edit', { id: entry.id, old_string, new_string })).toEqual({ id: entry.id, changed: true, replacements: 1 })
    const saved = f.data.readSettingLibrary(f.characterId), edited = saved.entries.find(item => item.id === entry.id)!
    expect(edited).toEqual({ ...before.entries.find(item => item.id === entry.id), content: prefix + new_string + suffix, updatedAt: edited.updatedAt })
    expect(saved.entries.filter(item => item.id !== entry.id)).toEqual(before.entries.filter(item => item.id !== entry.id))
    expect(saved.groups).toEqual(before.groups); expect(saved.promptPositions).toEqual(before.promptPositions)
    expect(saved.versions.find(version => version.id === 'synthetic-inactive-version')).toEqual(before.versions.find(version => version.id === 'synthetic-inactive-version'))
    expect(saved.versions.find(version => version.id === saved.activeVersionId)!.entries.find(item => item.id === entry.id)!.content).toBe(edited.content)
    expect(f.data.readSettingLibrary('synthetic-other-character')).toEqual(other)
    await f.ctx.fiber.dispose()
    const reopened = new Context(); cleanups.push(() => reopened.fiber.dispose()); await reopened.plugin(productDataPlugin)
    expect(reopened.eleckoiProductData.readSettingLibrary(f.characterId)).toEqual(saved)
  })
  it('rejects missing, ambiguous, empty and unchanged source fragments without writing', async () => {
    const f = await fixture(), entry = f.call('settings.create', { title: 'Synthetic repeated text', content: '相同片段\n中间\n相同片段' })
    const before = f.data.readSettingLibrary(f.characterId), update = vi.spyOn(f.data, 'updateSettingLibraryEntries')
    cleanups.push(() => update.mockRestore())
    for (const input of [
      { id: entry.id, old_string: '不存在的原文', new_string: '替换' },
      { id: entry.id, old_string: '相同片段', new_string: '替换' },
      { id: entry.id, old_string: '', new_string: '替换' },
      { id: entry.id, old_string: '中间', new_string: '中间' },
      { id: 'synthetic-missing', old_string: '中间', new_string: '替换' },
      { id: entry.id, old_string: '中间', new_string: '替换', characterId: 'synthetic-other-character' },
    ]) {
      expect(() => f.call('settings.edit', input)).toThrow()
      expect(f.data.readSettingLibrary(f.characterId)).toEqual(before)
    }
    expect(update).not.toHaveBeenCalled()
  })
  it('supports explicit replacement of every match and deletion without expanding replacement markers', async () => {
    const f = await fixture(), entry = f.call('settings.create', { title: 'Synthetic literal edit', content: '旧文字 / 旧文字 / 旧文字' })
    expect(f.call('settings.edit', { id: entry.id, old_string: '旧文字', new_string: '$& $1 $$', replace_all: true })).toMatchObject({ replacements: 3 })
    expect(f.call('settings.read', { id: entry.id }).content).toBe('$& $1 $$ / $& $1 $$ / $& $1 $$')
    expect(f.call('settings.edit', { id: entry.id, old_string: '$& $1 $$', new_string: '', replace_all: true })).toMatchObject({ replacements: 3 })
    expect(f.call('settings.read', { id: entry.id }).content).toBe(' /  / ')
  })
  it.each(['versions', 'activeVersionId', 'characterId'])('rejects unsupported opening field %s before saving', async field => {
    const f = await fixture(), before = f.data.readCharacterOpenings(f.characterId)
    const save = vi.spyOn(f.data, 'saveCharacterOpenings')
    cleanups.push(() => save.mockRestore())
    const { characterId: _owner, ...value } = f.call('character.read_openings')
    expect(() => f.call('character.save_openings', { ...value, [field]: field === 'versions' ? [] : 'synthetic-unrecognized' })).toThrow()
    expect(save).not.toHaveBeenCalled()
    expect(f.data.readCharacterOpenings(f.characterId)).toEqual(before)
  })

  it('does not expose or accept independent opening initial values in creator operations', async () => {
    const f = await fixture(), value = f.call('character.read_openings')
    expect(value.openingMessages[0]).not.toHaveProperty('initialVariableStateJson')
    const before = f.data.readCharacterOpenings(f.characterId)
    expect(() => f.saveOpenings({ openingMessages: [{ ...value.openingMessages[0], initialVariableStateJson: '{"synthetic":99}' }] })).toThrow()
    expect(f.data.readCharacterOpenings(f.characterId)).toEqual(before)
    const operation = f.operations.find(item => item.id === 'character.save_openings')!
    expect(JSON.stringify(operation.inputSchema)).not.toContain('initialVariableStateJson')
  })

  it('imports only supported opening fields from a card and never writes retired fields back', async () => {
    const f = await fixture()
    const saved = f.saveOpenings({ openingMessages: [{ id: 'synthetic-opening', title: 'Synthetic', content: 'Synthetic opening' }], defaultOpeningMessageId: 'synthetic-opening' })
    const card = characterExportRoot(f.data.exportCharacter(f.characterId, 'png'))
    card.character_openings = JSON.stringify({ ...saved, openingMessages: saved.openingMessages.map((message: object) => ({ ...message,
      initialVariableStateJson: '{"discarded":99}', futureFileMetadata: 'ignored',
    })) })
    const preview = f.data.prepareCharacterImports([{ displayName: 'synthetic-card.json', mimeType: 'application/json', base64: Buffer.from(JSON.stringify(card)).toString('base64') }], 'eleckoi')
    const id = f.data.commitCharacterImports(preview.token).importedCharacterIds[0]!
    expect(f.data.readCharacterOpenings(id).openingMessages).toEqual(saved.openingMessages)
    const exported = characterExportRoot(f.data.exportCharacter(id, 'png'))
    expect(exported.character_openings).not.toContain('initialVariableStateJson')
    expect(exported.character_openings).not.toContain('futureFileMetadata')
  })

  it('writes all independent openings, preserves every alternate and round-trips the complete card', async () => {
    const f = await fixture(), config = f.data.readVariableConfig(f.characterId);
    const indexes = [0, 5_000, 10_000];
    const messages = Array.from({ length: 10_001 }, (_, index) => ({ id: `synthetic-opening-${index}`, title: `合成开场-${index}`,
      content: `他在开场-${index}。${indexes.includes(index) ? '合成长正文他𠮷'.repeat(20_000) : ''}末尾他-${index}`,
      ...(index % 2 ? { variableVersionId: config.activeVersionId } : {}) }));
    f.saveOpenings({ enabled: true, openingMessages: messages,
      defaultOpeningMessageId: messages[5_000]!.id });
    const other = f.data.readCharacterOpenings('synthetic-other-character');
    const settings = f.data.readSettingLibrary(f.characterId);
    const desired = messages.map(message => ({ ...message, content: message.content.replaceAll('他', '她') }));
    const updated = f.saveOpenings({ openingMessages: desired });
    expect(updated.openingMessages).toEqual(desired);
    expect(updated.defaultOpeningMessageId).toBe(messages[5_000]!.id);
    expect(f.data.readSettingLibrary(f.characterId)).toEqual(settings);
    expect(f.data.readCharacterOpenings('synthetic-other-character')).toEqual(other);
    expect(Object.hasOwn(updated, 'versions')).toBe(false);
    for (const index of indexes) expect(updated.openingMessages[index].content.endsWith(`末尾她-${index}`)).toBe(true);
    const chat = f.data.createConversation({ metadata: { characterId: f.characterId } });
    expect(chat.messages[0]!.content).toBe(desired[5_000]!.content);
    expect(chat.messages[0]!.openingOptions).toHaveLength(desired.length);
    for (const format of ['png', 'zip'] as const) {
      const exported = f.data.exportCharacter(f.characterId, format);
      const preview = f.data.prepareCharacterImports([{ displayName: exported.fileName, mimeType: exported.mimeType, base64: exported.base64 }], 'eleckoi');
      const imported = f.data.commitCharacterImports(preview.token).importedCharacterIds[0]!;
      expect(f.data.readCharacterOpenings(imported).openingMessages).toEqual(desired);
    }
    const earlyCard = characterExportRoot(f.data.exportCharacter(f.characterId, 'png'));
    const oldSnapshot = { id: 'synthetic-early-current', name: '合成旧结构', enabled: updated.enabled,
      openingMessages: desired.map(message => ({ ...message, initialVariableStateJson: '' })), defaultOpeningMessageId: updated.defaultOpeningMessageId, createdAt: '', updatedAt: '' };
    earlyCard.character_openings = JSON.stringify({ ...updated, openingMessages: oldSnapshot.openingMessages, activeVersionId: oldSnapshot.id, name: oldSnapshot.name,
      versions: [oldSnapshot, { ...oldSnapshot, id: 'synthetic-early-other', openingMessages: [{ ...desired[0]!, initialVariableStateJson: '', content: '合成早期文件中的另一条正文' }], defaultOpeningMessageId: desired[0]!.id }] });
    const earlyPreview = f.data.prepareCharacterImports([{ displayName: 'synthetic-early-card.json', mimeType: 'application/json',
      base64: Buffer.from(JSON.stringify(earlyCard)).toString('base64') }], 'eleckoi');
    const earlyId = f.data.commitCharacterImports(earlyPreview.token).importedCharacterIds[0]!;
    const recovered = f.data.readCharacterOpenings(earlyId);
    expect(recovered.openingMessages.slice(0, desired.length)).toEqual(desired);
    expect(recovered.openingMessages).toHaveLength(desired.length + 1);
    expect(recovered.openingMessages.at(-1)).toMatchObject({ content: '合成早期文件中的另一条正文' });
    expect(Object.hasOwn(recovered, 'versions')).toBe(false);
    await f.ctx.fiber.dispose();
    const reopened = new Context(); cleanups.push(() => reopened.fiber.dispose()); await reopened.plugin(productDataPlugin);
    expect(reopened.eleckoiProductData.readCharacterOpenings(f.characterId)).toEqual(updated);
  }, 60_000);

  it('adds and removes alternates, preserves settings and rejects invalid opening saves atomically', async () => {
    const f = await fixture(), opening = f.call('character.read_openings');
    const initial = opening.openingMessages[0];
    f.saveOpenings({ openingMessages: [{ ...initial, content: '合成主开场白' }], enabled: true });
    let current = f.call('character.read_openings');
    const alternate = { id: 'synthetic-alternate', title: '合成备用', content: '合成备用正文' };
    f.saveOpenings({ openingMessages: [...current.openingMessages, alternate], defaultOpeningMessageId: alternate.id });
    current = f.call('character.read_openings');
    const settings = f.data.readSettingLibrary(f.characterId);
    for (const changes of [{ openingMessages: [alternate, alternate] }, { openingMessages: [] }, { defaultOpeningMessageId: 'synthetic-missing-opening' }]) {
      expect(() => f.saveOpenings(changes)).toThrow();
      expect(f.call('character.read_openings')).toEqual(current);
      expect(f.data.readSettingLibrary(f.characterId)).toEqual(settings);
    }
    f.saveOpenings({ openingMessages: [{ ...alternate, content: '' }] });
    expect(f.call('character.read_openings')).toMatchObject({ openingMessages: [{ ...alternate, content: '' }], defaultOpeningMessageId: alternate.id });
  });

  it('changes and clears opening variable-version bindings without activating an unbound configuration', async () => {
    const f = await fixture()
    const definition = { title: 'synthetic', objectId: '', enabled: true, type: 'number', defaultValue: '11', description: '', updateRule: '', readMode: 'required', order: 1, treeViewOrder: 1 }
    const first = f.call('variables.create', definition)
    const disabled = f.call('variables.create', { ...definition, title: '合成停用变量', enabled: false, order: 2 })
    const config = f.data.readVariableConfig(f.characterId)
    const secondVersionId = 'synthetic-opening-variable-version'
    f.data.saveVariableConfig(f.characterId, { ...config, versions: [...config.versions,
      { ...config.versions[0]!, id: secondVersionId, name: '合成备用变量版本', variables: config.variables.map(variable => ({ ...variable, defaultValue: '22' })) },
    ] })
    const fullRead = vi.spyOn(f.data, 'readVariableConfig')
    expect(f.call('variables.list')).toMatchObject({ activeVersionId: config.activeVersionId, versions: [...config.versions.map(({ id, name }) => ({ id, name })), { id: secondVersionId, name: '合成备用变量版本' }] })
    expect(f.call('variables.read', { id: first.id })).toMatchObject({ id: first.id, defaultValue: '11' })
    expect(f.call('variables.read_many', { ids: [disabled.id, first.id] }).variables).toMatchObject([
      { id: disabled.id, enabled: false }, { id: first.id, defaultValue: '11' },
    ])
    expect(() => f.call('variables.read_many', { ids: [first.id, 'missing-variable'] })).toThrow('missing-variable')
    expect(fullRead).not.toHaveBeenCalled()
    fullRead.mockRestore()
    const opening = f.call('character.read_openings')
    const message = { ...opening.openingMessages[0], content: '合成绑定开场', variableVersionId: config.activeVersionId }
    f.saveOpenings({ enabled: true, openingMessages: [message] })
    f.saveOpenings({ openingMessages: [{ ...message, variableVersionId: secondVersionId }] })
    let saved = f.call('character.read_openings')
    expect(saved.openingMessages[0]).toMatchObject({ variableVersionId: secondVersionId })
    expect(saved.openingMessages[0]).not.toHaveProperty('initialVariableStateJson')
    const bound = f.data.createConversation({ metadata: { characterId: f.characterId } })
    expect(JSON.parse(bound.messages[0]!.variableStateJson)).toEqual({ synthetic: 22 })
    expect(bound.messages[0]!.openingOptions![0]!.variableVersionId).toBe(secondVersionId)
    expect(JSON.parse(bound.messages[0]!.openingOptions![0]!.initialVariableStateJson)).toEqual({ synthetic: 22 })
    f.saveOpenings({ openingMessages: [{ ...saved.openingMessages[0], variableVersionId: '' }] })
    saved = f.call('character.read_openings')
    expect(saved.openingMessages[0]).toMatchObject({ variableVersionId: '' })
    const unbound = f.data.createConversation({ metadata: { characterId: f.characterId } })
    expect(JSON.parse(unbound.messages[0]!.variableStateJson)).toEqual({})
    expect(unbound.messages[0]!.openingOptions![0]).toMatchObject({ variableVersionId: '', initialVariableStateJson: '{}' })
    expect(f.data.readAuthorConversationState(unbound.conversation.id).variableConfig).toBeNull()
    expect(f.data.prepareConversationRuntime(unbound.conversation.id, 'Synthetic input').variableContext).toBeUndefined()
    expect(f.data.readConversationDetails(bound.conversation.id).messages[0]!.openingOptions).toEqual(bound.messages[0]!.openingOptions)
    await f.ctx.fiber.dispose()
    const reopened = new Context(); cleanups.push(() => reopened.fiber.dispose()); await reopened.plugin(productDataPlugin)
    expect(reopened.eleckoiProductData.readCharacterOpenings(f.characterId).openingMessages).toEqual(
      saved.openingMessages)
  })

  it('creates, copies and switches variable versions without rewriting other versions or rebinding a chat', async () => {
    const f = await fixture()
    const initial = f.call('variables.list')
    expect(initial.revision).toBe(0)
    const blank = f.call('variables.create_version', { name: '合成空白', expectedRevision: initial.revision })
    expect(blank).toMatchObject({ activeVersionId: blank.id, name: '合成空白', revision: 1 })
    expect(f.call('variables.list')).toMatchObject({ activeVersionId: blank.id, variables: [], revision: 1,
      versions: [...initial.versions, { id: blank.id, name: blank.name }] })
    const variable = f.call('variables.create', { title: 'synthetic', objectId: '', enabled: true, type: 'number', defaultValue: '27',
      description: '', updateRule: '', readMode: 'required', order: 1, treeViewOrder: 1 })
    f.call('variables.update_schema', { schemaCode: 'z.object({ synthetic: z.number() })' })
    const opening = f.call('character.read_openings')
    f.saveOpenings({ enabled: true, openingMessages: [{ ...opening.openingMessages[0], content: '合成开场', variableVersionId: blank.id }] })
    const chat = f.data.createConversation({ metadata: { characterId: f.characterId } })
    const before = f.data.readVariableConfig(f.characterId)
    const { revision } = f.call('variables.list')
    const copy = f.call('variables.create_version', { name: '合成副本', sourceVersionId: blank.id, expectedRevision: revision })
    expect(copy).toMatchObject({ activeVersionId: copy.id, revision: revision + 1 })
    expect(f.call('variables.read', { id: variable.id })).toEqual(variable)
    const copied = f.data.readVariableConfig(f.characterId)
    expect(copied).toMatchObject({ initialStateJson: before.initialStateJson, schemaCode: before.schemaCode, variables: before.variables })
    expect(copied.versions.slice(0, before.versions.length)).toEqual(before.versions)
    expect(() => f.call('variables.create_version', { name: '合成未保存', expectedRevision: revision })).toThrow('重新读取')
    expect(() => f.call('variables.create_version', { name: '合成副本', expectedRevision: copy.revision })).toThrow('名称已存在')
    expect(() => f.call('variables.create_version', { name: '合成未保存', sourceVersionId: 'missing-version', expectedRevision: copy.revision })).toThrow('missing-version')
    expect(() => f.call('variables.switch_version', { versionId: 'missing-version', expectedRevision: copy.revision })).toThrow('missing-version')
    const other = f.operations.find(item => item.id === 'variables.switch_version')!
    expect(() => other.execute('synthetic-other-character', { versionId: copy.id, expectedRevision: 0 })).toThrow(copy.id)
    expect(f.data.readVariableConfig(f.characterId)).toEqual(copied)
    const switched = f.call('variables.switch_version', { versionId: initial.activeVersionId, expectedRevision: copy.revision })
    expect(switched).toMatchObject({ id: initial.activeVersionId, activeVersionId: initial.activeVersionId, revision: copy.revision + 1 })
    expect(f.call('variables.switch_version', { versionId: switched.id, expectedRevision: switched.revision })).toEqual(switched)
    const final = f.data.readVariableConfig(f.characterId)
    expect(final.versions).toEqual(copied.versions)
    expect(final.variables).toEqual([])
    expect(f.call('character.read_openings').openingMessages[0].variableVersionId).toBe(blank.id)
    expect(f.data.readAuthorConversationState(chat.conversation.id).variableConfig?.activeVersionId).toBe(blank.id)
    await f.ctx.fiber.dispose()
    const reopened = new Context(); cleanups.push(() => reopened.fiber.dispose()); await reopened.plugin(productDataPlugin)
    expect(reopened.eleckoiProductData.readVariableConfig(f.characterId)).toEqual(final)
  })

  it('saves and reopens every object in a variable configuration larger than one SQL parameter budget', async () => {
    const f = await fixture(), config = f.data.readVariableConfig(f.characterId)
    const objects = Array.from({ length: 10_001 }, (_, index) => ({
      id: `synthetic-object-${index}`, name: `合成变量组-${index}`, parentId: '', enabled: true,
      description: `合成说明-${index}`, updateRule: '', dynamicKey: false, order: index + 1, treeViewOrder: index,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    }))
    const saved = f.data.saveVariableConfig(f.characterId, { ...config, objects: [...config.objects, ...objects] })
    expect(saved.objects.filter(object => object.id.startsWith('synthetic-object-'))).toHaveLength(objects.length)
    await f.ctx.fiber.dispose()
    const reopened = new Context()
    cleanups.push(() => reopened.fiber.dispose())
    await reopened.plugin(productDataPlugin)
    expect(reopened.eleckoiProductData.readVariableConfig(f.characterId)).toEqual(saved)
  })

  it('enables and disables keyword matching in an atomic batch, preserving content, keywords, versions and other characters', async () => {
    const f = await fixture(), other = f.data.saveSettingLibrary('synthetic-other-character', f.data.readSettingLibrary('synthetic-other-character'))
    const entries = ['first', 'second'].map(title => f.call('settings.create', { title, content: `Synthetic ${title}`, keywords: ['synthetic-trigger'], keywordIgnoreCase: false }))
    expect(entries.every(entry => !entry.enabled)).toBe(true)
    const before = f.data.readSettingLibrary(f.characterId)
    f.call('settings.update_many', { updates: entries.map(entry => ({ id: entry.id, changes: { enabled: true, triggerMode: 'agent_tool', agentReadStrategy: 'keyword' } })) })
    let library = f.data.readSettingLibrary(f.characterId)
    for (const entry of entries) {
      expect(f.call('settings.read', { id: entry.id })).toMatchObject({ content: entry.content, keywords: ['synthetic-trigger'], keywordIgnoreCase: false, agentReadStrategy: 'keyword', enabled: true })
      expect(f.call('settings.list').entries).toContainEqual(expect.objectContaining({ id: entry.id, readStrategy: '关键词触发' }))
      expect(library.versions.find(version => version.id === library.activeVersionId)!.entries.find(item => item.id === entry.id)!.agentReadStrategy).toBe('keyword')
    }
    expect(f.call('settings.list').entries.filter((entry: { keywordMatch: boolean }) => entry.keywordMatch)).toHaveLength(2)
    expect(f.data.readSettingLibrary('synthetic-other-character')).toEqual(other)
    expect(library.activeVersionId).toBe(before.activeVersionId)
    const unchanged = library
    for (const updates of [
      [{ id: entries[0].id, changes: { enabled: false } }, { id: 'synthetic-missing', changes: { enabled: false } }],
      [{ id: entries[0].id, changes: { enabled: false } }, { id: entries[1].id, changes: { dynamicMode: 'ejs_reference' } }],
      [{ id: entries[0].id, changes: { enabled: false } }, { id: entries[0].id, changes: { enabled: true } }],
    ]) {
      expect(() => f.call('settings.update_many', { updates })).toThrow()
      expect(f.data.readSettingLibrary(f.characterId)).toEqual(unchanged)
    }
    f.call('settings.update', { id: entries[0].id, changes: { agentReadStrategy: 'normal' } })
    library = f.data.readSettingLibrary(f.characterId)
    expect(library.entries.find(item => item.id === entries[0].id)).toMatchObject({ agentReadStrategy: 'normal', keywords: ['synthetic-trigger'], content: entries[0].content })
    expect(library.entries.find(item => item.id === entries[1].id)!.agentReadStrategy).toBe('keyword')
  })

  it('renames and moves setting folders without changing entry identities, rejects cycles and removes exactly the requested subtree', async () => {
    const f = await fixture(), group = (name: string, parentId = '') => f.call('settings.create_group', { name, parentId, order: 1, treeViewOrder: 1 })
    const root = group('Synthetic root'), child = group('Synthetic child', root.id), sibling = group('Synthetic sibling')
    const entry = f.call('settings.create', { title: 'Synthetic nested entry', groupId: child.id, content: 'Synthetic content' })
    const other = f.call('settings.create', { title: 'Synthetic retained entry', groupId: sibling.id, content: 'Synthetic retained content' })
    expect(f.call('settings.update_group', { id: root.id, changes: { name: 'Synthetic renamed root', parentId: sibling.id } })).toMatchObject({ id: root.id, parentId: sibling.id })
    let library = f.data.readSettingLibrary(f.characterId)
    expect(library.entries.find(item => item.id === entry.id)).toMatchObject({ groupId: child.id, content: entry.content })
    expect(library.versions.find(version => version.id === library.activeVersionId)!.groups.find(item => item.id === root.id)!.name).toBe('Synthetic renamed root')
    for (const input of [{ id: sibling.id, changes: { parentId: child.id } }, { id: root.id, changes: { parentId: 'synthetic-missing' } }, { id: 'synthetic-missing', changes: { name: 'Synthetic name' } }]) {
      expect(() => f.call('settings.update_group', input)).toThrow()
      expect(f.data.readSettingLibrary(f.characterId)).toEqual(library)
    }
    expect(f.call('settings.remove_group', { id: root.id })).toEqual({ removedGroupIds: [root.id, child.id], removedEntryIds: [entry.id] })
    library = f.data.readSettingLibrary(f.characterId)
    expect(library.groups.map(item => item.id)).toEqual([sibling.id])
    expect(library.entries.find(item => item.id === other.id)).toMatchObject({ groupId: sibling.id, content: other.content })
    expect(library.entries.some(item => item.id === entry.id)).toBe(false)
  })

  it('updates only the selected character group and preserves other characters and profile fields', async () => {
    const f = await fixture(), before = f.data.readCharacters()
    const selected = before.items.find(item => item.id === f.characterId)!
    expect(f.call('character.update', { group: 'Synthetic selected group' })).toMatchObject({ group: 'Synthetic selected group', persona: selected.persona })
    expect(f.data.readCharacters().items.filter(item => item.id !== f.characterId)).toEqual(before.items.filter(item => item.id !== f.characterId))
    expect(f.call('character.update', { group: '' }).group).toBe('')
  })

  it('edits variable groups, preserves variable identities, rejects invalid parents and protects runtime configuration', async () => {
    const f = await fixture(), group = (name: string, parentId = '') => f.call('variables.create_object', { name, parentId, enabled: true, description: '', updateRule: '', dynamicKey: false, order: 1, treeViewOrder: 1 })
    const root = group('SyntheticRoot'), child = group('SyntheticChild', root.id), sibling = group('SyntheticSibling')
    const variable = f.call('variables.create', { title: 'score', objectId: child.id, enabled: true, type: 'number', defaultValue: '20', description: '', updateRule: '', readMode: 'required', order: 1, treeViewOrder: 1 })
    expect(f.call('variables.update_object', { id: root.id, changes: { name: 'SyntheticRenamed', description: 'Synthetic description' } })).toMatchObject({ id: root.id, name: 'SyntheticRenamed' })
    const config = f.data.readVariableConfig(f.characterId)
    expect(config.variables.find(item => item.id === variable.id)).toEqual(variable)
    expect(JSON.parse(config.initialStateJson)).toMatchObject({ SyntheticRenamed: { SyntheticChild: { score: 20 } } })
    expect(config.versions.find(version => version.id === config.activeVersionId)!.objects.find(item => item.id === root.id)!.name).toBe('SyntheticRenamed')
    for (const input of [{ id: root.id, changes: { parentId: child.id } }, { id: root.id, changes: { parentId: 'synthetic-missing' } },
      { id: root.id, changes: { parentId: VARIABLE_INITIALIZATION_OBJECT_ID } }, { id: VARIABLE_INITIALIZATION_OBJECT_ID, changes: { name: 'Synthetic forbidden name' } }]) {
      expect(() => f.call('variables.update_object', input)).toThrow()
      expect(f.data.readVariableConfig(f.characterId)).toEqual(config)
    }
    expect(() => f.call('variables.remove_object', { id: VARIABLE_INITIALIZATION_OBJECT_ID })).toThrow('不能删除')
    expect(f.call('variables.remove_object', { id: root.id })).toEqual({ removedObjectIds: [root.id, child.id], removedVariableIds: [variable.id] })
    expect(f.data.readVariableConfig(f.characterId).objects.map(item => item.id)).toEqual([VARIABLE_INITIALIZATION_OBJECT_ID, sibling.id])
    expect(f.data.readVariableConfig(f.characterId).variables).toEqual([])
  })




  it('saves empty disabled script drafts and refuses to enable them without altering valid data', async () => {
    const f = await fixture()
    const draft = f.call('scripts.create', { expectedRevision: 0, name: '合成空白草稿', content: '' })
    expect(draft.item).toMatchObject({ content: '', enabled: false })
    const before = f.call('scripts.read', { id: draft.item.id })
    expect(() => f.call('scripts.update', { id: draft.item.id, expectedRevision: before.revision, changes: { enabled: true } })).toThrow('源码为空')
    expect(f.call('scripts.read', { id: draft.item.id })).toEqual(before)
  })
  it.each([{ group: undefined }, { group: '' }, { group: '合成新分组' }])('creates a blank character with optional group=$group and preserves existing character identities', async ({ group }) => {
    const f = await fixture(), before = f.data.readCharacters()
    const create = f.operations.find(item => item.id === 'character.create')!
    expect(create.target).toBe('new-character')
    const created = create.execute('', { name: '合成新角色', ...(group === undefined ? {} : { group }) }) as { id: string }
    const after = f.data.readCharacters()
    expect(after.items).toHaveLength(before.items.length + 1)
    expect(after.active_character_id).toBe(before.active_character_id)
    expect(after.items.find(item => item.id === created.id)).toMatchObject({ name: '合成新角色', group: group ?? '', avatar: '',
      persona: { opening: '', assistant_avatar: '', assistant_square: '', assistant_cover: '', show_opening: true } })
    expect(after.items.filter(item => item.id !== created.id)).toEqual(before.items)
    for (const input of [{ name: '' }, { name: '   ' }, { name: '合成新角色', characterId: f.characterId }, {}]) {
      expect(() => create.execute('', input)).toThrow()
    }
    expect(f.data.readCharacters()).toEqual(after)
    expect(() => f.operations.find(item => item.id === 'character.update')!.execute('', { name: '不能改到其他角色' })).toThrow('重新选择角色')
  })
  it('preserves mixed EJS bodies when changing reading policies', async () => {
    const f = await fixture()
    const schema = f.operations.find(item => item.id === 'settings.create')!.inputSchema as any
    expect(schema.properties.agentReadStrategy.enum).toEqual(['required', 'keyword', 'normal'])
    const before = f.data.readSettingLibrary(f.characterId)
    expect(() => f.call('settings.create', { title: '合成错误档位', agentReadStrategy: 'unsupported' })).toThrow()
    expect(f.data.readSettingLibrary(f.characterId)).toEqual(before)
    const reference = f.call('settings.create', { title: '合成素材', enabled: false, content: '合成文字' })
    const dynamicReference = f.call('settings.create', { title: '合成动态素材', enabled: false, contentMode: 'ejs', content: '<%= getvar("score") %>' })
    expect(f.call('settings.read', { id: dynamicReference.id })).toMatchObject({ contentMode: 'ejs', enabled: false, content: '<%= getvar("score") %>' })
    f.call('settings.update', { id: reference.id, changes: { contentMode: 'ejs' } })
    expect(f.call('settings.read', { id: reference.id }).contentMode).toBe('ejs')
    f.call('settings.update', { id: reference.id, changes: { contentMode: 'plain_text' } })
    const controller = f.call('settings.create', { title: '合成控制器', contentMode: 'ejs', content: '<%- await getwi("合成素材") %>' })
    expect(f.call('settings.list').entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: reference.id, readStrategy: '无规则', enabled: false, contentMode: 'plain_text' }),
      expect.objectContaining({ id: controller.id, readStrategy: '无规则', enabled: false, contentMode: 'ejs' }),
    ]))
    f.call('settings.update', { id: controller.id, changes: { agentReadStrategy: 'required', enabled: true } })
    expect(f.call('settings.read', { id: controller.id })).toMatchObject({ agentReadStrategy: 'required', enabled: true, contentMode: 'ejs', content: controller.content })
    expect(f.call('settings.list').entries).toContainEqual(expect.objectContaining({ id: controller.id, readStrategy: '常驻触发' }))
  })
  it('publishes an executable authoring example that stores dynamic references as source', async () => {
    const f = await fixture();
    const example = creatorToolsets.find(item => item.id === 'settings')!.examples![0];
    expect(example.title).toBe('动态人物状态引用');
    if (!('arguments' in example) || !('operation' in example)) throw new Error('Setting example must include the actual operation arguments');
    f.call('settings.create', { title: '固定规则', enabled: false, contentMode: 'plain_text', content: '合成固定规则' });
    const reference = f.call(example.operation, example.arguments);
    const source = f.call('settings.read', { id: reference.id });
    expect(source).toMatchObject({ title: '人物状态', enabled: false, contentMode: 'ejs', content: example.arguments.content });
    const createSchema = f.operations.find(item => item.id === 'settings.create')!.inputSchema as any;
    expect(createSchema.properties.dynamicMode).toBeUndefined();
    expect(createSchema.properties.contentMode.description).toContain('递归');
    expect(f.call('settings.list').entries).toContainEqual(expect.objectContaining({ id: reference.id, enabled: false, contentMode: 'ejs' }));
  })
  it('evaluates the documented Zod example and retains the previous code on invalid output', async () => {
    const f = await fixture()
    f.call('variables.create', { title: 'score', objectId: '', enabled: true, type: 'number', defaultValue: '20', description: '', updateRule: '', readMode: 'required', order: 1, treeViewOrder: 1 })
    const example = creatorToolsets.find(item => item.id === 'variables')!.examples[0]
    expect(f.call('variables.validate_schema', { schemaCode: example.schemaCode, state: example.state }).state).toEqual({ score: 20, flags: { ready: true }, level: 3 })
    f.call('variables.update_schema', { schemaCode: example.schemaCode })
    const before = f.data.readVariableConfig(f.characterId)
    expect(() => f.call('variables.update_schema', { schemaCode: 'z.object({ score: z.number().max(1) })' })).toThrow()
    expect(() => f.call('variables.validate_schema', { schemaCode: 'z.object({}).transform(() => undefined)' })).toThrow('JSON')
    expect(f.data.readVariableConfig(f.characterId)).toEqual(before)
  })
  it('stores native modules as files, uses exact revisions and keeps other libraries unchanged', async () => {
    const f = await fixture(), source = creatorToolsets.find(item => item.id === 'scripts')!.examples[0].content
    const global = f.data.readScriptLibrary('global', ''), other = f.data.readScriptLibrary('character', 'synthetic-other-character')
    const folder = f.call('scripts.create_folder', { name: '合成分组', expectedRevision: 0 })
    const created = f.call('scripts.create', { name: '合成计算脚本', folderId: folder.item.id, content: source, expectedRevision: folder.revision })
    expect(created.item).toMatchObject({ enabled: false, runtime: { kind: 'eleckoi-module', apiVersion: 1 } })
    expect(f.call('scripts.list').enabled).toBe(false)
    const workspace = f.data.readScriptWorkspace('character', f.characterId)
    const file = join(workspace.path, workspace.entries.find(item => item.id === created.item.id)!.file)
    expect(readFileSync(file, 'utf8')).toBe(source)
    expect(() => f.call('scripts.update', { id: created.item.id, expectedRevision: folder.revision, changes: { content: 'export default () => {}' } })).toThrow('重新读取')
    expect(readFileSync(file, 'utf8')).toBe(source)
    expect(() => f.call('scripts.remove_folder', { id: folder.item.id, expectedRevision: created.revision })).toThrow('空脚本文件夹')
    const updated = f.call('scripts.update', { id: created.item.id, expectedRevision: created.revision, changes: { enabled: true, data: { multiplier: 2 } } })
    const moved = f.call('scripts.move', { id: created.item.id, expectedRevision: updated.revision, folderId: '' })
    const configured = f.call('scripts.configure', { expectedRevision: moved.revision, changes: { enabled: true } })
    expect(configured.enabled).toBe(true)
    const removed = f.call('scripts.remove', { id: created.item.id, expectedRevision: configured.revision })
    expect(existsSync(file)).toBe(false)
    f.call('scripts.remove_folder', { id: folder.item.id, expectedRevision: removed.revision })
    expect(f.data.readScriptLibrary('global', '')).toEqual(global)
    expect(f.data.readScriptLibrary('character', 'synthetic-other-character')).toEqual(other)
  })
  it('previews HTML display replacement using the real processor without writing or changing prompt content', async () => {
    const f = await fixture(), collection = f.call('regex.list')
    const created = await f.call('regex.create', { expectedRevision: collection.revision,
      tests: [example('<meter>25</meter>', '<div>数值：25</div>')], rule: {
      name: '合成展示', pattern: '/<meter>(\\d+)<\\/meter>/g', replacement: '<div>数值：$1</div>', targets: ['AiOutput'], enabled: true,
      displayOnly: true, promptOnly: false, runOnEdit: false, order: 0, minDepth: null, maxDepth: 2,
    } })
    const before = f.data.readRegexRules(f.characterId)
    const preview = (surface: string, depth = 0, isEdit = false) => f.call('regex.test', { text: '<meter>25</meter>', rule: created.rule, target: 'AiOutput', surface, depth, isEdit })
    expect(await preview('Display')).toMatchObject({ output: '<div>数值：25</div>', changed: true })
    expect(await preview('Prompt')).toMatchObject({ output: '<meter>25</meter>', appliesToSurface: false })
    expect((await preview('Display', 3)).changed).toBe(false)
    expect((await preview('Display', 0, true)).changed).toBe(false)
    await expect(f.call('regex.update', { id: created.rule.id, expectedRevision: created.revision, changes: { pattern: '/(/g' } })).rejects.toThrow()
    expect(f.data.readRegexRules(f.characterId)).toEqual(before)
    const update = { id: created.rule.id, expectedRevision: created.revision, changes: { replacement: '<p>$1</p>' } }
    await expect(f.call('regex.update', update)).rejects.toThrow('缺少样例')
    await expect(f.call('regex.update', { ...update, tests: [example('no match', 'no match')] })).rejects.toThrow('没有匹配任何样例')
    await expect(f.call('regex.update', { ...update, tests: [example('<meter>25</meter>', '<p>26</p>')] })).rejects.toThrow('expectedOutput')
    expect(f.data.readRegexRules(f.characterId)).toEqual(before)
    const changed = await f.call('regex.update', { ...update, tests: [example('<meter>25</meter>', '<p>25</p>'), example('unrelated', 'unrelated')] })
    expect(changed.rule.targets).toEqual(['AiOutput'])
    f.call('regex.remove', { id: created.rule.id, expectedRevision: changed.revision })
    expect(f.call('regex.list').rules).toEqual([])
  })
  it('saves regex EJS, awaits preview variables, rejects preview errors and preserves source across disk reopen', async () => {
    const f = await fixture(), collection = f.call('regex.list')
    const created = await f.call('regex.create', { expectedRevision: collection.revision,
      tests: [{ ...example('TOKEN', '<p>24</p>'), variables: { score: 12 } }], rule: {
      name: '合成异步显示', pattern: 'TOKEN', replacement: '<p><%= await Promise.resolve(getvar("score") * 2) %></p>',
      targets: ['AiOutput'], enabled: true, displayOnly: true, promptOnly: false, runOnEdit: false, order: 0,
    } })
    const before = f.data.readRegexRules(f.characterId)
    const input = { text: 'TOKEN', rule: created.rule, target: 'AiOutput', surface: 'Display' }
    expect(await f.call('regex.test', { ...input, variables: { score: 12 } })).toEqual({ output: '<p>24</p>', changed: true, appliesToSurface: true })
    expect(await f.call('regex.test', { ...input, surface: 'Prompt' })).toEqual({ output: 'TOKEN', changed: false, appliesToSurface: false })
    await expect(f.call('regex.test', input)).rejects.toThrow()
    await expect(f.call('regex.test', { ...input, rule: { ...created.rule, replacement: '<% if ( %>' } })).rejects.toThrow()
    expect(f.data.readRegexRules(f.characterId)).toEqual(before)
    await f.ctx.fiber.dispose()
    const reopened = new Context(); cleanups.push(() => reopened.fiber.dispose()); await reopened.plugin(productDataPlugin)
    const read = creatorCapabilities(reopened.eleckoiProductData).find(operation => operation.id === 'regex.read')!
    expect(read.execute(f.characterId, { id: created.rule.id })).toEqual({ ...created, scope: 'character', ownerId: f.characterId, enabled: before.characterEnabled ?? true })
  })

  it('tests new regexes saved through current or inactive versions and can still switch an existing version', async () => {
    const f = await fixture(), kind = 'regex', target = { scope: 'character' }
    const { document, library } = f.call('editorVersions.read', { kind, target })
    const rule: RegexRule = { id: 'version-regex', name: 'Synthetic version rule', pattern: 'TOKEN', replacement: 'first',
      targets: ['AiOutput'], enabled: true, displayOnly: true, promptOnly: false, runOnEdit: false, order: 0,
      trimStrings: [], minDepth: null, maxDepth: null, substituteRegex: 0 }
    const current = { ...library.versions[0], content: JSON.stringify({ enabled: true, rules: [rule] }) }
    const other = { ...rule, replacement: 'second' }
    const inactive = { id: 'synthetic-inactive', name: 'Synthetic inactive', content: JSON.stringify({ enabled: true, rules: [other] }) }
    const input = { kind, documents: [{ ...document, characterRules: [rule] }], versions: [{ ...library, versions: [current, inactive] }] }
    const activeTests = { scope: 'character', ruleId: rule.id, tests: [example('TOKEN', 'first')] }
    await expect(f.call('editorVersions.save', { ...input, ruleTests: [activeTests], versions: [{ ...library, versions: [current,
      { ...inactive, content: JSON.stringify({ enabled: true, rules: [{ ...other, pattern: '*broken' }] }) }] }] })).rejects.toThrow('Nothing to repeat')
    await expect(f.call('editorVersions.save', input)).rejects.toThrow('缺少样例')
    await expect(f.call('editorVersions.save', { ...input, ruleTests: [activeTests] })).rejects.toThrow('缺少样例')
    expect(f.call('regex.list').rules).toEqual([])
    const saved = await f.call('editorVersions.save', { ...input, ruleTests: [activeTests,
      { scope: 'character', ruleId: rule.id, versionId: inactive.id, tests: [example('TOKEN', 'second')] }] })
    expect(f.call('regex.list').rules).toEqual([rule])
    await f.call('editorVersions.save', { kind, documents: [{ ...saved.documents[0], characterRules: [other] }],
      versions: [{ ...saved.versions[0], activeVersionId: inactive.id }] })
    expect(f.call('regex.list').rules).toEqual([other])
  })

  it.each(['character', 'preset', 'global'] as const)('expands regex macros from %s rules in settings, message display and the tester', async (scope) => {
    const { data } = await fixture()
    const characterId = 'synthetic-regex-character', characterName = 'Regex (Character)', userName = 'Regex User'
    data.createCharacter({ id: characterId, name: characterName })
    data.savePersona({ ...data.readPersona(), user_name: userName })
    const setting = data.readSettingLibrary(characterId)
    const entry = { ...emptyEntry('synthetic-macro-setting'), title: 'Synthetic macro setting', content: 'TOKEN', openingMessages: [] }
    data.saveSettingLibrary(characterId, { ...setting, entries: [...setting.entries, entry] })
    const preset = data.createAgentPreset('Synthetic macro preset', '', 'roleplay')
    data.setActiveAgentPreset(preset.id)
    const ownerId = scope === 'character' ? characterId : scope === 'preset' ? preset.id : ''
    const library = data.readRegexLibrary(scope, ownerId)
    const rule: RegexRule = {
      id: 'synthetic-macro-replacement', name: 'Synthetic replacement', pattern: 'TOKEN',
      replacement: '{{char}}', targets: ['AiOutput', 'SettingContent'], enabled: true,
      displayOnly: false, promptOnly: false, runOnEdit: false, order: 0
    }
    const escapedRule: RegexRule = {
      ...rule, id: 'synthetic-macro-match', pattern: '/^{{char}}$/u', replacement: '{{user}}', substituteRegex: 2, order: 1
    }
    data.saveRegexLibrary({ ...library, rules: [rule, escapedRule] }, [rule.id, escapedRule.id])
    const { conversation } = data.createConversation({ metadata: { characterId } })
    const runtime = data.prepareConversationRuntime(conversation.id, 'Synthetic message')
    expect(runtime.conversationContext.settingLibrary?.entries.find(item => item.id === entry.id)?.content).toBe(userName)
    expect(data.readSettingLibrary(characterId).entries.find(item => item.id === entry.id)?.content).toBe('TOKEN')
    const [message] = data.projectConversationMessages(conversation.id, [{
      id: 'synthetic-regex-message', role: 'assistant', content: 'TOKEN', variableStateJson: '{}', status: 'complete', createdAt: ''
    }])
    expect(message).toMatchObject({ sourceContent: 'TOKEN', displayContent: userName })
    expect(await data.testRegexRule('TOKEN', rule, 'AiOutput')).toEqual({ output: '测试角色', validationMessage: null })
    expect(await data.testRegexRule('测试角色', escapedRule, 'AiOutput')).toEqual({ output: '测试用户', validationMessage: null })
  })

  it('uses the explicit test variable snapshot for display macros and keeps unresolved macros literal without it', async () => {
    const { data } = await fixture()
    const rule: RegexRule = {
      id: 'synthetic-variable-macro', name: 'Synthetic variable macro', pattern: 'TOKEN',
      replacement: '{{get_message_variable::name}}', targets: ['AiOutput'], enabled: true,
      displayOnly: true, promptOnly: false, runOnEdit: false, order: 0
    }
    const variablesJson = '{"name":"A+B"}'
    expect(await data.testRegexRule('TOKEN', rule, 'AiOutput', { variablesJson }))
      .toEqual({ output: 'A+B', validationMessage: null })
    expect(await data.testRegexRule('TOKEN', rule, 'AiOutput', { variablesJson: 'null' }))
      .toEqual({ output: rule.replacement, validationMessage: null })
    const patternRule: RegexRule = {
      ...rule, pattern: '/^{{get_message_variable::name}}$/u', replacement: 'matched', substituteRegex: 2
    }
    expect(await data.testRegexRule('A+B', patternRule, 'AiOutput', { variablesJson }))
      .toEqual({ output: 'matched', validationMessage: null })
    expect(await data.testRegexRule('AB', patternRule, 'AiOutput', { variablesJson }))
      .toEqual({ output: 'AB', validationMessage: null })
  })

  it('renders a status frontend only at an explicit placeholder in the reply', async () => {
    const { data, characterId } = await fixture()
    const library = data.readRegexLibrary('character', characterId)
    const rule: RegexRule = {
      id: 'synthetic-status-frontend', name: '合成状态栏', pattern: '<StatusPlaceHolderImpl/>',
      replacement: '<div>SYNTHETIC_STATUS</div>', targets: ['AiOutput'], enabled: true, order: 0,
      displayOnly: true, promptOnly: false, runOnEdit: false,
    }
    const acrossBlocks: RegexRule = { ...rule, id: 'synthetic-cross-block', name: '合成跨段匹配', order: 1,
      pattern: '/门开了。\\s*上车。|我来了。\\s*车从前院驶出。/g', replacement: '已接上。' }
    data.saveRegexLibrary({ ...library, rules: [rule, acrossBlocks] }, [rule.id, acrossBlocks.id])
    const { conversation } = data.createConversation({ metadata: { characterId } })
    const blocks = ['门开了。', '上车。', '我来了。', '车从前院驶出。'].map((text, index) => ({
      id: `block:${index}`, text, kind: 'speech' as const, speakerName: index === 2 ? '合成发言乙' : '合成发言甲'
    }))
    const project = (content: string, roleplayBlocks?: typeof blocks, status: 'complete' | 'streaming' = 'complete') => data.projectConversationMessages(conversation.id, [{
      id: 'synthetic-roleplay-reply', role: 'assistant', content, variableStateJson: '{}', status, createdAt: '',
      ...(roleplayBlocks ? { roleplayReply: true, roleplayBlocks } : {}),
    }])[0]!
    const joinBlocks = (segments: typeof blocks) => segments.map(block => block.text).join('\n\n')
    const plain = joinBlocks(blocks)
    expect(project(plain, blocks, 'streaming').displayContent).toBe(plain)
    const multipart = project(plain, blocks)
    expect(multipart.sourceContent).toBe(plain)
    expect(multipart.displayContent).toBe('合成发言甲：已接上。\n\n合成发言乙：我来了。\n\n合成发言甲：车从前院驶出。')
    expect(multipart.roleplayGroups).toEqual([
      { id: 'block:0', sourceText: '门开了。\n\n上车。', displayText: '已接上。' },
      { id: 'block:2', sourceText: '我来了。', displayText: '我来了。' },
      { id: 'block:3', sourceText: '车从前院驶出。', displayText: '车从前院驶出。' },
    ])
    expect(project(plain, blocks)).toEqual(multipart)

    const explicit = blocks.map((block, index) => index === 1
      ? { ...block, text: `${block.text}\n\n<StatusPlaceHolderImpl/>` } : block)
    expect(project(joinBlocks(explicit)).displayContent).toContain('SYNTHETIC_STATUS')
    expect(project(joinBlocks(explicit), explicit).roleplayGroups?.map(group => group.displayText.includes('SYNTHETIC_STATUS')))
      .toEqual([true, false, false])
  })
})
