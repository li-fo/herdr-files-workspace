export function resolveLocation(browseLocations, { props, spaces, focused, panes, isWindows, tabContext }) {
  if (props()?.viewer) return { cwd: props().viewer.root, on: props().viewer.on };
  const space = spaces().find(s => s.active);
  // Composition terminals can belong to another Space. Keep the file browser
  // on the selected Space, using its tab instead of the pinned terminal's cwd.
  const actual = focused();
  const selectedTab = space?.tabs?.find(t => t.active)?.id;
  const on = space?.machine ?? null;
  const previous = browseLocations.get(space?.id);
  if (previous?.cwd && previous.on === on) return previous;
  const allPanes = panes();
  const ownTabs = new Set(space?.tabs?.map(t => t.id));
  const focusedPane = actual?.pane && allPanes.find(p => p.pane === actual.pane
    && (!space?.tabs || ownTabs.has(p.tab)));
  const agent = focusedPane?.program?.agent && focusedPane.cwd ? focusedPane
    : allPanes.find(p => ownTabs.has(p.tab) && p.program?.agent && p.cwd);
  const locationFor = cwd => ({cwd: !on && isWindows() ? cwd?.replaceAll("\\", "/") : cwd, on});
  if (space?.id && agent) {
    const current = locationFor(agent.cwd);
    browseLocations.set(space.id, current);
    return current;
  }
  // Until an agent appears, a configured remote Space has a stable starting folder.
  if (on && space?.folder) return locationFor(space.folder);
  const tab = selectedTab || actual?.tab;
  const fileTab = tabContext(tab, space?.id);
  if (fileTab && fileTab.on === on) return locationFor(fileTab.root);
  const shell = focusedPane || allPanes.find(p => p.tab === selectedTab && p.cwd);
  return locationFor(shell?.cwd || (actual?.pane && (!space?.tabs || ownTabs.has(actual.tab)) ? actual.cwd : null) || space?.folder);
}
