import { spawnSync } from "node:child_process";

const isProduction = process.env.VERCEL_ENV === "production";
const hasStagingCredential = typeof process.env.RH_STAGING_ADMIN_PASSWORD === "string"
  && process.env.RH_STAGING_ADMIN_PASSWORD.length >= 24;
const checks = ["test:syntax", "test:static", "test:unit", "test:browser"];

function run(script) {
  console.log("\\n> npm run " + script);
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
    : "Vercel Preview: running syntax, static-security, unit and browser checks."
);

for (const check of checks) run(check);

if (!isProduction && hasStagingCredential) {
  console.log("Isolated staging credential detected; running the staging smoke suite.");
  run("test:staging");
} else if (!isProduction) {
  console.log("Staging smoke suite skipped: no branch-scoped Preview staging credential is available. No staging secrets are required for this build.");
}

run("build:preview");
