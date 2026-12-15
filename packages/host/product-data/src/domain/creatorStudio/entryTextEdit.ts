import { z } from 'zod'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

export const entryTextEditFields = {
  old_string: z.string().min(1).describe('要替换的准确原文；包含必要上下文以唯一定位，不做正则或模板展开。'),
  new_string: z.string().describe('替换文本，按字面量写入；空字符串表示删除该片段。'),
  replace_all: z.boolean().optional().describe('默认 false，仅允许原文唯一匹配；明确要替换全部匹配时设为 true。'),
}

export function entryTextEdit(content: string, input: { old_string: string; new_string: string; replace_all?: boolean | undefined }) {
  if (input.old_string === input.new_string) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '原文和替换文本不能相同。', { field: 'new_string' })
  const parts = content.split(input.old_string)
  const replacements = parts.length - 1
  if (!replacements) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, '正文中找不到 old_string，请重新读取并提供准确原文。', { what: '要替换的原文片段' })
  if (replacements > 1 && input.replace_all !== true) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupDuplicate, 'old_string 出现多次，请补充上下文使原文唯一；明确替换全部时才使用 replace_all。', { what: '要替换的原文片段' })
  return { content: parts.join(input.new_string), replacements }
}
