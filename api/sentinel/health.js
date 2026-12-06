import { timingSafeEqual } from "node:crypto";

const GITHUB_REPO = "ehabsamirryad-alt/Regal_Homes";
const CLOUDFLARE_ACCOUNT_ID = "42eb84cda28788392a3b38a684fd16cb";
const CLOUDFLARE_WORKER = "www";
const VERCEL_PROJECT_ID = "prj_T1T3iKiY2GI9MDY5WGp7g3mzQhSS";
const VERCEL_TEAM_ID = "team_5IY9tHHNMH70gg9r3FRrL4p8";

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function check(name, url, token, extraHeaders = {}) {
  if (!token) return { name, ok: false, status: "missing_secret" };
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...extraHeaders },
      signal: AbortSignal.timeout(8000),
      cache: "no-store"
    });
    return { name, ok: response.ok, status: response.status };
  } catch {
    return { name, ok: false, status: "network_error" };
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }

  const expected = process.env.SENTINEL_BRIDGE_SECRET;
  const supplied = req.headers["x-sentinel-bridge-secret"];
  if (!expected || !safeEqual(expected, supplied)) {
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }

  const githubToken = process.env.GITHUB_READ_TOKEN;
  const cloudflareToken = process.env.CLOUDFLARE_READ_TOKEN;
  const vercelToken = process.env.VERCEL_TOKEN;

  const [githubRepo, githubActions, cloudflareVerify, cloudflareWorker, vercelProject] = await Promise.all([
    check("github_repository_read", `https://api.github.com/repos/${GITHUB_REPO}`, githubToken, { "X-GitHub-Api-Version": "2022-11-28" }),
    check("github_actions_read", `https://api.github.com/repos/${GITHUB_REPO}/actions/runs?per_page=1`, githubToken, { "X-GitHub-Api-Version": "2022-11-28" }),
    check("cloudflare_token_valid", "https://api.cloudflare.com/client/v4/user/tokens/verify", cloudflareToken),
    check("cloudflare_worker_read", `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CLOUDFLARE_WORKER}`, cloudflareToken),
    check("vercel_project_read", `https://api.vercel.com/v9/projects/${VERCEL_PROJECT_ID}?teamId=${VERCEL_TEAM_ID}`, vercelToken)
  ]);

  const checks = [githubRepo, githubActions, cloudflareVerify, cloudflareWorker, vercelProject];
  const missing = [
    ["GITHUB_READ_TOKEN", githubToken],
    ["CLOUDFLARE_READ_TOKEN", cloudflareToken],
    ["VERCEL_TOKEN", vercelToken]
  ].filter(([, value]) => !value).map(([key]) => key);

  return res.status(200).json({
    ok: checks.every((item) => item.ok) && missing.length === 0,
    bridge: "authenticated",
    checkedAt: new Date().toISOString(),
    checks,
    missingSecrets: missing
  });
}
