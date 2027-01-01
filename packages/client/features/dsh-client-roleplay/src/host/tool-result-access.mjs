import { productFailure, ELECKOI_FAILURE_CODES } from '@eleckoi/dsh-product-api'

export const RESULT_READERS = Object.freeze({
  settings: 'eleckoi_read_setting_files',
  variables: 'eleckoi_read_variables',
  creator: 'eleckoi_call_capability',
})

const sources = Object.freeze({
  settings: ['eleckoi_glob_setting_files', 'eleckoi_grep_setting_files', 'eleckoi_read_setting_files', 'eleckoi_apply_setting_patch'],
  variables: ['eleckoi_glob_variables', 'eleckoi_grep_variables', 'eleckoi_read_variables', 'eleckoi_apply_variable_patch'],
  creator: ['eleckoi_list_toolsets', 'eleckoi_describe_toolset', 'eleckoi_call_capability'],
})

export const resultReadParameter = {
  type: 'object',
  description: '普通调用必须省略整个 result，不填 null、空对象或 "undefined" 占位。仅凭本工具组已有的溢出回执续读时，只传 result，file_path 使用回执的准确路径。按 next_offset 连续读取直到 null，无总量或页数上限；query 为区分大小写的文字搜索。文件失效时重新查询源数据，不重做写操作。',
  additionalProperties: false,
  properties: {
    file_path: { type: 'string', required: true },
    offset: { type: 'integer', description: 'UTF-8 字节偏移量，默认 0；后续使用 next_offset。' },
    limit: { type: 'integer', description: '本页最多读取字节数，默认 32768；搜索时为本页命中数，默认 50。可续读全部结果。' },
    query: { type: 'string', description: '可选的文字搜索，不是正则表达式。' },
  },
}

export function resultDomain(toolName) {
  return Object.keys(sources).find(domain => sources[domain].includes(toolName))
}

export function canReadResult(domain, toolName) {
  return sources[domain]?.includes(toolName) === true
}

export function mixesResultWithOperation(args) {
  return args != null && Object.hasOwn(args, 'result') && Object.keys(args).some(key => key !== 'result')
}

// Only failed reads need a corrected example. Do not dispatch it or look up the paths a second time.
function ordinaryReadExample(name, { result: _result, ...ordinary }) {
  const variables = name === RESULT_READERS.variables
  if (!variables && name !== RESULT_READERS.settings) return
  if (!Array.isArray(ordinary.paths) || !ordinary.paths.length) return
  if (!ordinary.paths.every(path => typeof path === 'string' && (variables ? path.startsWith('/') : path.trim() !== ''))) return
  for (const [key, value] of Object.entries(ordinary)) {
    if (key === 'paths') continue
    if (!variables || !Number.isSafeInteger(value)) return
    if ((key === 'offset' || key === 'char_offset') && value >= 0) continue
    if ((key === 'limit' || key === 'char_limit') && value > 0) continue
    return
  }
  return ordinary
}

export function readerErrorContent(exec, result) {
  if (!result.isError || exec.signal.aborted || !mixesResultWithOperation(exec.arguments)) return
  return [...result.content, { type: 'text', text: JSON.stringify({ recovery: {
    reason: 'mixed_call_forms', operation_executed: false,
    next_step: '普通读取请保留 paths，删除整个 result，不用占位值。若要续读，只传 result，file_path 必须来自本工具组已有的溢出回执。',
    ordinary_arguments: ordinaryReadExample(exec.name, exec.arguments),
  } }) }]
}

export function readToolResult(ctx, args, exec, domain) {
  if (mixesResultWithOperation(args) || !args.result || typeof args.result !== 'object' || Array.isArray(args.result)) {
    throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '续读工具结果时只传 result，不同时传普通业务参数。', { field: 'result' })
  }
  const store = ctx.get('spillStore')
  if (typeof store?.readResult !== 'function') throw productFailure(ELECKOI_FAILURE_CODES.lifecycleNotReady, '当前 Host 未提供本工具组的结果续读服务。', { what: '工具结果续读服务' })
  return store.readResult(args.result, exec, domain)
}
