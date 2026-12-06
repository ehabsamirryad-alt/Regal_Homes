import { spawnSync } from "node:child_process";

const isProduction = process.env.VERCEL_ENV === "production";
const checks = isProduction
  ? ["test:syntax", "test:static", "test:unit", "test:browser"]
  : ["verify"];

function run(script) {
  console.log("\n> npm run " + script);
  const result = spawnSync("npm", ["run", script], {
    stdio: "inherit",
    env: process.env,
    shell: process.platform === "win32"
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log(
  isProduction
    ? "Vercel production: running syntax, static-security, unit and browser checks; staging credentials are intentionally not required."
    : "Vercel Preview: running the full verification suite, including isolated staging smoke tests."
);

for (const check of checks) run(check);
run("build:preview");
