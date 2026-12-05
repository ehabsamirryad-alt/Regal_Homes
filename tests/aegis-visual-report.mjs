import { readdir, readFile, writeFile } from "node:fs/promises";

const dir = process.env.AEGIS_SCREENSHOT_DIR || "/tmp/aegis-visual";
let files = [];
try { files = (await readdir(dir)).filter(name => name.startsWith("axe-") && name.endsWith(".json")); } catch {}
const reports = [];
for (const name of files) {
  try { reports.push({ name, ...JSON.parse(await readFile(dir + "/" + name, "utf8")) }); } catch {}
}
const violations = reports.flatMap(report => (report.violations || []).map(item => ({
  file: report.name, page: report.page, viewportWidth: report.viewportWidth,
  id: item.id, impact: item.impact || "unspecified", help: item.help,
  description: item.description, nodes: item.nodes || []
})));
const severity = { critical: 0, serious: 1, moderate: 2, minor: 3, unspecified: 4 };
violations.sort((a,b) => (severity[a.impact] ?? 4) - (severity[b.impact] ?? 4));
const lines = [
  "# AEGIS visual UX and accessibility report",
  "",
  "This report is generated from the current repository UI using synthetic API responses. It does not inspect production visitor data or authenticated production sessions.",
  "",
  `- Screens / viewports scanned: ${reports.length}`,
  `- Accessibility violations: ${violations.length}`,
  `- Total passing rules: ${reports.reduce((n,r)=>n+(r.passes||0),0)}`,
  `- Incomplete rules needing manual review: ${reports.reduce((n,r)=>n+(r.incomplete||0),0)}`,
  ""
];
if (!violations.length) lines.push("No WCAG A/AA violations were returned by axe-core in the captured screens. Manual UX review is still recommended.");
for (const item of violations) {
  lines.push(`## ${item.impact.toUpperCase()} — ${item.help}`);
  lines.push(`- Rule: ${item.id}`);
  lines.push(`- Screen: ${item.page} / viewport ${item.viewportWidth}px`);
  lines.push(`- Evidence: ${item.file}`);
  if (item.description) lines.push(`- Why it matters: ${item.description}`);
  for (const node of item.nodes.slice(0,8)) {
    lines.push(`- Element: ${(node.target||[]).join(", ")}`);
    if (node.summary) lines.push(`  - Suggested correction: ${node.summary.replace(/\n/g," ").slice(0,700)}`);
  }
  lines.push("");
}
const output = lines.join("\n");
await writeFile("/tmp/aegis-visual-report.md", output, { mode: 0o600 });
console.log(JSON.stringify({ reports: reports.length, violations: violations.length, critical: violations.filter(x=>x.impact==="critical").length, serious: violations.filter(x=>x.impact==="serious").length, output: "/tmp/aegis-visual-report.md" }));
