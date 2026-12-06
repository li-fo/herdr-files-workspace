export const statusLabels = { blocked: "승인 대기", done: "완료", working: "작업 중", idle: "대기 중" };
export function favoriteChoices(ss, list, terminals = []) {
  const helpers = new Set(terminals.filter(t => t.parent).map(t => t.address));
  const seen = new Set();
  const choices = list.filter(a => {
    if (a.parent || helpers.has(a.address) || seen.has(a.address)) return false;
    seen.add(a.address);
    return true;
  }).map(a => {
      const space = ss.find(s => s.id === a.space);
      const tab = space?.tabs?.find(t => t.id === a.tab);
      const title = a.title?.trim();
      const pathTitle = /^(?:[^\s@]+@[^\s:]+:\s*|~[\\/]|[\\/]|[a-z]:[\\/])/i.test(title ?? "");
      const name = (tab?.named && tab.name) || (!pathTitle && title !== a.address && title)
        || space?.name || a.space_name || a.program?.name || a.address;
      return { kind: "Agent", id: a.address, space: a.space, name, machine: space?.machine || "This computer",
        program: a.program, status: a.status };
    });
  return [...ss.map(s => {
    const members = choices.filter(a => a.space === s.id && Object.hasOwn(statusLabels, a.status))
      .sort((a, b) => a.id.localeCompare(b.id));
    const counts = {};
    for (const member of members) counts[member.status] = (counts[member.status] ?? 0) + 1;
    return { kind: "Space", id: s.id, name: s.name, machine: s.machine || "This computer", active: s.active, members, counts };
  }), ...choices];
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
