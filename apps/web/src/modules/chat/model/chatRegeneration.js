export function findLatestRegenerateTargetMessageId(items) {
  if (!Array.isArray(items)) return "";
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    const id = String(item?.id || "").trim();
    if (!id || id === "opening" || item?.pending) continue;
    if (item?.role === "user" || item?.role === "assistant") {
      return id;
    }
  }
  return "";
}
