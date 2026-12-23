// Report a Problem (Diagnostics.swift): the text the person reads before saving it. Built from counts, versions and
// switches, never from note text or titles, and cleaned once more: home folders become ~, titles become ‹title›.
const SHORTEST_TITLE = 3;

export function redact(line, { titles, home }) {
  const paths = line.replaceAll(home, "~").replace(/\/(?:Users|home)\/[^/\s"']+/g, "~").replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, "~");
  return titles.filter((t) => t.length >= SHORTEST_TITLE).reduce((out, t) => out.replaceAll(t, "‹title›"), paths);
}

const rows = (values) => Object.keys(values).sort().map((k) => `${k}: ${values[k]}`);

export function report({ description, app, system, displays, counts, switches, performance = [], log, includeLog }, { titles, home }) {
  const facts = [
    "", "## Draft", app, "", "## System", system, ...displays.map((d) => `Display: ${d}`), "", "## Vault (counts only)", ...rows(counts), "", "## Settings", ...rows(switches),
    ...(performance.length ? ["", "## Performance", ...performance] : []),
    ...(includeLog ? ["", `## Log (last ${log.length} lines; events and ids only)`, ...log] : []),
    "", "Not included: note text, note titles, file names, the vault's location, attachments.",
  ];
  // The description is the person's own words and stays as written.
  return ["# Draft problem report", "", "## What happened", description || "(no description)", ...facts.map((l) => redact(l, { titles, home }))].join("\n");
}
