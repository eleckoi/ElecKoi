import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { regexVersionContentSchema, type EditorLibraryVersions } from '@shared/contracts/editorVersions/schemas'
import { regexRuleSurfaceSchema, regexRuleTargetSchema, type RegexRule, type RegexRuleEditorCollection } from '@shared/contracts/regex/schemas'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'
import { ruleAppliesToSurface, validateRegexRule } from '@shared/foundation/regex/RegexRuleProcessor'

type ProductData = Context['eleckoiProductData']

export const regexExampleSchema = z.strictObject({
  text: z.string().describe('独立的样例输入，选能够验证预期变化的文本。'),
  target: regexRuleTargetSchema,
  surface: regexRuleSurfaceSchema,
  variables: z.record(z.string(), z.json()).nullable().optional(),
  depth: z.number().int().nonnegative().optional(),
  isEdit: z.boolean().optional(),
})
export const regexTestsSchema = z.array(regexExampleSchema.extend({
  expectedOutput: z.string().describe('整段样例的预期结果。检查不匹配样例时填写原文。'),
})).min(1).describe('用实际引擎试跑候选规则。失败不保存，可用 regex.test 查看实际结果。')
export const regexVersionTestsSchema = z.array(z.strictObject({
  scope: z.enum(['global', 'character']),
  ruleId: z.string().min(1),
  versionId: z.string().min(1).optional().describe('编辑非当前命名版本时填写准确编号；当前配置省略。'),
  tests: regexTestsSchema,
})).describe('为新增或改写的规则按归属和编号提供样例。已有规则的复制、切换版本或仅排序不需要样例。')

type RegexExample = z.output<typeof regexExampleSchema>
type RegexTests = z.output<typeof regexTestsSchema>
type RegexVersionTests = z.output<typeof regexVersionTestsSchema>

export async function previewCreatorRegex(data: ProductData, rule: RegexRule, sample: RegexExample, signal?: AbortSignal, onMatch?: () => void) {
  const { text, target, surface, variables, depth, isEdit } = sample
  const { trimStrings, minDepth, maxDepth, substituteRegex, ...required } = rule
  const previewRule = { ...required, ...(trimStrings === undefined ? {} : { trimStrings }),
    ...(minDepth === undefined ? {} : { minDepth }), ...(maxDepth === undefined ? {} : { maxDepth }),
    ...(substituteRegex === undefined ? {} : { substituteRegex }) }
  const result = await data.testRegexRule(text, previewRule, target, {
    surface, ...(variables === undefined ? {} : { variablesJson: JSON.stringify(variables) }),
    ...(depth === undefined ? {} : { depth }), ...(isEdit === undefined ? {} : { isEdit }), ...(onMatch ? { onMatch } : {}),
  }, signal)
  if (result.validationMessage) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, result.validationMessage, { field: '正则规则' })
  return { output: result.output, changed: result.output !== text, appliesToSurface: ruleAppliesToSurface(rule, surface, target) }
}

export function regexBehavior(rule: RegexRule): string {
  return JSON.stringify([rule.id, rule.pattern, rule.replacement, rule.targets, rule.displayOnly, rule.promptOnly,
    rule.runOnEdit, rule.trimStrings ?? [], rule.minDepth ?? null, rule.maxDepth ?? null, rule.substituteRegex ?? 0])
}

export async function verifyCreatorRegex(data: ProductData, rule: RegexRule, tests: RegexTests | undefined, signal?: AbortSignal) {
  const failure = validateRegexRule(rule)
  if (failure) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, failure, { field: 'rule.pattern' })
  if (!tests?.length) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid,
    `正则「${rule.name}」缺少样例。提交 tests，包含输入、目标、作用场景和预期输出。`, { field: 'tests' })
  const candidate = { ...rule, enabled: true }
  let matched = false
  for (const [index, sample] of tests.entries()) {
    signal?.throwIfAborted()
    const preview = await previewCreatorRegex(data, candidate, { ...sample, depth: sample.depth ?? 0 }, signal, () => { matched = true })
    if (preview.output !== sample.expectedOutput) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid,
      `正则「${rule.name}」的样例 ${index + 1} 结果与 expectedOutput 不一致。可先用 regex.test 查看实际结果。`, { field: `tests.${index}.expectedOutput` })
  }
  if (!matched) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid,
    `正则「${rule.name}」没有匹配任何样例，请提供在指定目标、场景和深度下应当命中的样例。`, { field: 'tests' })
  signal?.throwIfAborted()
}

export async function verifyCreatorRegexVersions(data: ProductData, document: RegexRuleEditorCollection, versions: EditorLibraryVersions[],
  ruleTests: RegexVersionTests = [], signal?: AbortSignal) {
  const current = data.readRegexEditor(document.target)
  const key = (scope: string, ruleId: string, versionId?: string) => JSON.stringify([scope, ruleId, versionId])
  const supplied = new Map(ruleTests.map(item => [key(item.scope, item.ruleId, item.versionId), item.tests]))
  if (supplied.size !== ruleTests.length) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '同一正则规则的试跑样例重复。', { field: 'ruleTests' })
  for (const scope of ['global', 'character'] as const) {
    const field = scope === 'global' ? 'globalRules' : 'characterRules'
    const library = versions.find(item => item.kind === 'regex' && item.scope === scope)
    const known = new Set(current[field].map(regexBehavior))
    if (library) {
      const previous = data.readEditorLibraryVersions({ kind: 'regex', scope, ownerId: library.ownerId })
      for (const version of previous.versions) {
        for (const rule of regexVersionContentSchema.parse(JSON.parse(version.content)).rules) known.add(regexBehavior(rule))
      }
    }
    const verify = async (rules: RegexRule[], versionId?: string) => {
      for (const rule of rules) {
        const identity = regexBehavior(rule)
        const sampleKey = key(scope, rule.id, versionId)
        const tests = supplied.get(sampleKey)
        if (known.has(identity) && !tests) continue
        await verifyCreatorRegex(data, rule, tests, signal)
        known.add(identity)
        supplied.delete(sampleKey)
      }
    }
    await verify(document[field])
    for (const version of library?.versions ?? []) {
      if (version.id === library?.activeVersionId) continue
      await verify(regexVersionContentSchema.parse(JSON.parse(version.content)).rules, version.id)
    }
  }
  if (supplied.size) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid,
    '部分正则试跑样例未对应本次提交的规则，请检查 scope、ruleId 和 versionId。', { field: 'ruleTests' })
}
