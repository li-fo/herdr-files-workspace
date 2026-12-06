export const statusLabels = { blocked: "승인 대기", done: "완료", working: "작업 중", idle: "대기 중" };
export function favoriteChoices(ss, list) {
  const totals = new Map(), seen = new Set();
  for (const a of list) {
    if (seen.has(a.address) || !Object.hasOwn(statusLabels, a.status)) continue;
    seen.add(a.address);
    const counts = totals.get(a.space) ?? {};
    counts[a.status] = (counts[a.status] ?? 0) + 1;
    totals.set(a.space, counts);
  }
  return [
    ...ss.map(s => {
      const counts = totals.get(s.id) ?? {};
      const status = Object.keys(statusLabels).find(k => counts[k] || s.status === k);
      return { kind: "Space", id: s.id, name: s.name, machine: s.machine || "This computer", active: s.active, counts, status };
    }),
    ...list.map(a => {
      const space = ss.find(s => s.id === a.space);
      const tab = space?.tabs?.find(t => t.id === a.tab);
      const title = a.title?.trim();
      const pathTitle = /^(?:[^\s@]+@[^\s:]+:\s*|~[\\/]|[\\/]|[a-z]:[\\/])/i.test(title ?? "");
      const name = (tab?.named && tab.name) || (!pathTitle && title !== a.address && title)
        || space?.name || a.space_name || a.program?.name || a.address;
      return { kind: "Agent", id: a.address, name, machine: space?.machine || "This computer",
        program: a.program, status: a.status };
    })
  ];
}

export function sameFavorite(a, b) {
  return a.kind === b.kind && a.id === b.id;
}

export function reorderFavorites(entries, source, target, after) {
  const from = entries.findIndex(item => sameFavorite(item, source));
  const to = entries.findIndex(item => sameFavorite(item, target));
  if (from < 0 || to < 0 || from === to) return entries;
  const next = entries.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to - Number(from < to) + Number(after), 0, moved);
  return next;
}
