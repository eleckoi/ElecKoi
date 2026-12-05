function keywordDelimiters(value) {
  return [...value.matchAll(/<%[\s\S]*?(?:%>|$)|[,，、\n]/g)]
    .filter(match => !match[0].startsWith("<%"));
}

function normalizeKeywordValues(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value).trim())
    .filter(Boolean))];
}

export function commitKeywordDraft(keywords, draft) {
  const value = String(draft);
  const committed = [...keywords];
  let start = 0;
  for (const { index } of keywordDelimiters(value)) {
    committed.push(value.slice(start, index));
    start = index + 1;
  }
  return normalizeKeywordValues([...committed, value.slice(start)]);
}

export function splitKeywordDraft(keywords, draft) {
  const value = String(draft);
  const lastDelimiter = keywordDelimiters(value).at(-1)?.index;
  if (lastDelimiter === undefined) return { keywords, draft: value };
  return {
    keywords: commitKeywordDraft(keywords, value.slice(0, lastDelimiter)),
    draft: value.slice(lastDelimiter + 1),
  };
}
