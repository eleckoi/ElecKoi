export function applySidebarOrder(items, order) {
  if (!Array.isArray(order) || !order.length) return items;
  const remaining = new Map(items.map(item => [item.id, item]));
  const ordered = [];
  for (const id of order) {
    if (!remaining.has(id)) continue;
    ordered.push(remaining.get(id));
    remaining.delete(id);
  }
  return ordered.concat([...remaining.values()]);
}
