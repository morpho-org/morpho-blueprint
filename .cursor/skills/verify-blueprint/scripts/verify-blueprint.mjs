#!/usr/bin/env node
// verify-blueprint: boot the Blueprint app, check it is worth driving, drive every feature-map entry
// like a user and write a pass/fail JSON report with screenshots. Every command prints one JSON object
// on stdout. Exit 0: ok. Exit 1: a check or journey failed. Exit 3: nothing failed, but a journey was
// inconclusive (the watch address lacked a balance it needs). See ../SKILL.md.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = path.resolve(SKILL_DIR, "../../..");
const FEATURES_DIR = path.join(SKILL_DIR, "features");
const HOME = path.resolve(process.env.VERIFY_BLUEPRINT_HOME ?? path.join(os.homedir(), ".cache", "verify-blueprint"));
const REPO_KEY = createHash("sha256").update(REPO).digest("hex").slice(0, 8);
const PLAYWRIGHT_VERSION = "1.66.1";
const DEFAULT_PORT = 3210;
const PROBE_VAULT = "8453:0x7BfA7C4f149E7415b73bdeDfe609237e29CBF34A";

// Variables the app reads at boot (src/config/index.ts). Names only: values are never printed.
const REQUIRED_ENV = [
  "NEXT_PUBLIC_REOWN_PROJECT_ID",
  "MAINNET_RPC_URL_1",
  "BASE_RPC_URL_1",
  "MORPHO_INTERNAL_API_URL",
  "MORPHO_INTERNAL_API_KEY",
];
const OPTIONAL_ENV = [
  "NEXT_PUBLIC_URL",
  "BASE_RPC_URL_2",
  "POLYGON_RPC_URL_1",
  "UNICHAIN_RPC_URL_1",
  "KATANA_RPC_URL_1",
  "ARBITRUM_RPC_URL_1",
  "WORLDCHAIN_RPC_URL_1",
  "HYPEREVM_RPC_URL_1",
];

function out(result, code) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(code ?? (result.ok ? 0 : 1));
}

function fail(error, hint, extra = {}) {
  out({ ok: false, error, hint, ...extra }, 1);
}

function git(...args) {
  try {
    return execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function revision() {
  const status = git("status", "--porcelain", "--untracked-files=no");
  return { commit: git("rev-parse", "HEAD"), branch: git("rev-parse", "--abbrev-ref", "HEAD"), dirty: Boolean(status) };
}

function readEnvFiles() {
  const values = {};
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    const full = path.join(REPO, file);
    if (!existsSync(full)) continue;
    for (const line of readFileSync(full, "utf8").split("\n")) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  }
  for (const [key, value] of Object.entries(process.env)) if (value) values[key] = value;
  return values;
}

function envPresence() {
  const env = readEnvFiles();
  const has = (name) => Boolean(env[name]);
  return {
    missingRequired: REQUIRED_ENV.filter((name) => !has(name)),
    presentOptional: OPTIONAL_ENV.filter(has),
    env,
  };
}

// Mirrors src/common/utils/morphoApiConfig.ts: which Core REST host the app reads, and with which key.
function morphoApiTarget(env) {
  if (env.MORPHO_INTERNAL_API_KEY)
    return { base: env.MORPHO_INTERNAL_API_URL, key: env.MORPHO_INTERNAL_API_KEY, kind: "internal" };
  if (env.MORPHO_REST_API_URL) return { base: env.MORPHO_REST_API_URL, key: env.MORPHO_API_KEY, kind: "rest" };
  if (env.MORPHO_API_URL) return { base: new URL(env.MORPHO_API_URL).origin, key: env.MORPHO_API_KEY, kind: "legacy" };
  return {
    base: "https://api.morpho.org",
    key: env.MORPHO_API_KEY,
    kind: env.MORPHO_API_KEY ? "public-keyed" : "public-keyless",
  };
}

const statePath = (port) => path.join(HOME, "instances", `${REPO_KEY}-${port}.json`);

function readState(port) {
  const file = statePath(port);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function fetchWithTimeout(url, init = {}, ms = 15_000) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
}

function loadPlaywright(from) {
  const dirs = [from, process.env.VERIFY_PLAYWRIGHT_FROM, path.join(HOME, "pw"), REPO].filter(Boolean);
  for (const dir of dirs) {
    const require = createRequire(path.join(path.resolve(dir), "noop.js"));
    for (const name of ["playwright-core", "playwright", "@playwright/test"]) {
      try {
        const mod = require(name);
        if (mod.chromium && existsSync(mod.chromium.executablePath()))
          return { chromium: mod.chromium, from: dir, name };
      } catch {}
    }
  }
  return null;
}

const PLAYWRIGHT_HINT = "run: node .cursor/skills/verify-blueprint/scripts/verify-blueprint.mjs setup";

// ---------- setup ----------
function setup() {
  const prefix = path.join(HOME, "pw");
  mkdirSync(prefix, { recursive: true });
  if (!existsSync(path.join(prefix, "package.json")))
    writeFileSync(path.join(prefix, "package.json"), '{"private":true}\n');
  const install = spawnSync(
    "npm",
    ["install", "--prefix", prefix, "--no-audit", "--no-fund", `playwright-core@${PLAYWRIGHT_VERSION}`],
    {
      encoding: "utf8",
    },
  );
  if (install.status !== 0) fail("npm install playwright-core failed", install.stderr.slice(-800));
  const browsers = spawnSync(path.join(prefix, "node_modules", ".bin", "playwright-core"), ["install", "chromium"], {
    encoding: "utf8",
  });
  if (browsers.status !== 0) fail("playwright-core install chromium failed", browsers.stderr.slice(-800));
  const pw = loadPlaywright(prefix);
  out({
    ok: Boolean(pw),
    playwright: pw && { from: pw.from, module: pw.name, chromium: pw.chromium.executablePath() },
  });
}

// ---------- launch ----------
async function launch(opts) {
  const port = Number(opts.port);
  const mode = opts.mode;
  if (!["prod", "dev"].includes(mode))
    fail(`unknown --mode ${mode}`, "use --mode prod (next build + next start) or --mode dev (next dev)");
  const existing = readState(port);
  if (existing && alive(existing.pid)) {
    fail(
      `an instance launched by this skill already runs on port ${port}`,
      "run doctor to reuse it, or cleanup first",
      { instance: existing },
    );
  }
  if (!(await portFree(port))) {
    fail(
      `port ${port} is in use by a process this skill did not start`,
      "pick another --port; never drive or kill an instance you did not launch",
    );
  }
  const env = envPresence();
  if (env.missingRequired.length) {
    fail(
      "required environment variables are missing",
      "put the Vercel Preview variables in .env.local (vercel env pull .env.local --environment=preview), never in git",
      {
        missing: env.missingRequired,
      },
    );
  }
  if (!existsSync(path.join(REPO, "node_modules", ".bin", "next")))
    fail("dependencies are not installed", "run: pnpm install --frozen-lockfile");

  mkdirSync(path.join(HOME, "instances"), { recursive: true });
  const rev = revision();
  const logFile = path.join(HOME, "instances", `${REPO_KEY}-${port}.log`);
  const startedAt = Date.now();
  let build = null;
  if (mode === "prod" && !opts["skip-build"]) {
    // A build reuses the data the last one cached, such as the list of markets, which the app keeps for a day.
    rmSync(path.join(REPO, ".next", "cache", "fetch-cache"), { recursive: true, force: true });
    const result = spawnSync("pnpm", ["exec", "next", "build"], {
      cwd: REPO,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    writeFileSync(`${logFile}.build`, `${result.stdout}\n${result.stderr}`);
    build = { exitCode: result.status, seconds: Math.round((Date.now() - startedAt) / 1000), log: `${logFile}.build` };
    if (result.status !== 0) fail("next build failed", `read ${build.log}`, { build, revision: rev });
  }
  const buildIdFile = path.join(REPO, ".next", "BUILD_ID");
  if (mode === "prod" && !existsSync(buildIdFile)) fail("no production build in .next", "launch without --skip-build");

  const args =
    mode === "prod"
      ? ["exec", "next", "start", "-p", String(port), "-H", "127.0.0.1"]
      : ["exec", "next", "dev", "--turbopack", "-p", String(port), "-H", "127.0.0.1"];
  const fd = openSync(logFile, "w");
  const child = spawn("pnpm", args, {
    cwd: REPO,
    detached: true,
    stdio: ["ignore", fd, fd],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  child.unref();
  const baseUrl = `http://127.0.0.1:${port}`;
  const state = {
    pid: child.pid,
    port,
    baseUrl,
    mode,
    repo: REPO,
    ...rev,
    buildId: mode === "prod" ? readFileSync(buildIdFile, "utf8").trim() : null,
    startedAt: new Date(startedAt).toISOString(),
    logFile,
    build,
  };
  writeFileSync(statePath(port), JSON.stringify(state, null, 2));

  const deadline = Date.now() + (mode === "dev" ? 300_000 : 120_000);
  let last = "not answering";
  while (Date.now() < deadline) {
    if (!alive(child.pid)) fail("the server exited during startup", `read ${logFile}`, { instance: state });
    try {
      const response = await fetchWithTimeout(`${baseUrl}/earn`, {}, 240_000);
      const html = await response.text();
      if (response.status === 200 && html.includes('href="/earn/')) {
        out({ ok: true, ready: true, readyAfterSeconds: Math.round((Date.now() - startedAt) / 1000), instance: state });
      }
      last = `/earn answered ${response.status} without vault rows`;
    } catch (error) {
      last = String(error.message ?? error);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(`not ready: ${last}`, `read ${logFile}, then run cleanup`, { instance: state });
}

// ---------- doctor ----------
async function runDoctor(port, { playwrightFrom } = {}) {
  const checks = [];
  const check = (name, ok, detail, hint) => checks.push({ name, ok, detail, ...(ok ? {} : { hint }) });
  const state = readState(port);
  check(
    "instance-state",
    Boolean(state),
    state ? statePath(port) : "no instance launched by this skill on this port",
    "run launch",
  );
  if (state) {
    check("process-alive", alive(state.pid), `pid ${state.pid}`, "the server died: run cleanup, then launch");
    const rev = revision();
    const fresh = rev.commit === state.commit && rev.dirty === state.dirty;
    check(
      "serves-checkout",
      fresh || state.mode === "dev",
      `launched at ${state.commit}${state.dirty ? " (dirty)" : ""}, checkout at ${rev.commit}${rev.dirty ? " (dirty)" : ""}`,
      "the checkout moved since launch: cleanup and launch again so the proof covers this commit",
    );
    try {
      const response = await fetchWithTimeout(`${state.baseUrl}/earn`, {}, 240_000);
      const html = await response.text();
      check(
        "earn-answers",
        response.status === 200 && html.includes('href="/earn/'),
        `/earn ${response.status}`,
        `read ${state.logFile}`,
      );
    } catch (error) {
      check("earn-answers", false, String(error.message ?? error), `read ${state.logFile}`);
    }
    const batch = Array.from({ length: 8 }, (_, id) => ({ jsonrpc: "2.0", id, method: "eth_blockNumber", params: [] }));
    for (const chainId of [8453, 1]) {
      let ok = false;
      let detail;
      try {
        const response = await fetchWithTimeout(`${state.baseUrl}/api/rpc/${chainId}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: state.baseUrl },
          body: JSON.stringify(batch),
        });
        const body = await response.json().catch(() => null);
        ok = response.status === 200 && Array.isArray(body) && body.every((entry) => entry.result);
        detail = `chain ${chainId}: a batch of 8 through /api/rpc answered ${response.status}${ok ? "" : ` ${JSON.stringify(body)?.slice(0, 160)}`}`;
      } catch (error) {
        detail = `chain ${chainId}: ${error.message ?? error}`;
      }
      if (chainId === 8453) {
        check(
          "rpc-batch-base",
          ok,
          detail,
          "the deposit and withdraw journeys simulate on Base: give BASE_RPC_URL_1 or _2 a provider that accepts batches of 32",
        );
      } else {
        checks.push({
          name: "rpc-batch-mainnet",
          ok: true,
          warning: !ok,
          detail: ok ? detail : `${detail}; the vault-v2-actions-ethereum journey builds its transactions there`,
        });
      }
    }
  }
  const env = envPresence();
  check(
    "env-required",
    env.missingRequired.length === 0,
    env.missingRequired.length
      ? `missing ${env.missingRequired.join(", ")}`
      : `all present; optional present: ${env.presentOptional.join(", ") || "none"}`,
    "vercel env pull .env.local --environment=preview",
  );
  const quota = await probeQuota(morphoApiTarget(env.env));
  check("morpho-api-quota", quota.ok, quota.detail, quota.hint);
  const pw = loadPlaywright(playwrightFrom);
  check("playwright", Boolean(pw), pw ? `${pw.name} from ${pw.from}` : "not found", PLAYWRIGHT_HINT);
  return { ok: checks.every((c) => c.ok), port, instance: state, checks };
}

async function probeQuota(api) {
  try {
    const response = await fetchWithTimeout(`${api.base}/v0/vaults-v1/${PROBE_VAULT}`, {
      headers: api.key ? { "x-api-key": api.key } : {},
    });
    const body = await response.text();
    const limited = response.status === 429;
    return {
      ok: response.status === 200,
      status: response.status,
      limited,
      detail: `${api.kind} Core REST answered ${response.status}${limited ? `: ${body.slice(0, 160)}` : ""}`,
      hint: limited
        ? `${api.kind} Core REST is rate limited: check that .env.local holds the Preview variables (vercel env pull .env.local --environment=preview), or wait for the window to reset`
        : "Core REST is unreachable",
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      limited: false,
      detail: String(error.message ?? error),
      hint: "Core REST is unreachable",
    };
  }
}

// ---------- features ----------
function featureMap() {
  return readdirSync(FEATURES_DIR)
    .filter((file) => file.endsWith(".md") && file !== "README.md")
    .map((file) => file.replace(/\.md$/, ""))
    .sort();
}

async function coverage() {
  const { JOURNEYS } = await import("./journeys.mjs");
  const mapped = featureMap();
  const journeys = Object.keys(JOURNEYS).sort();
  return {
    mapped,
    journeys,
    withoutJourney: mapped.filter((id) => !journeys.includes(id)),
    withoutMapEntry: journeys.filter((id) => !mapped.includes(id)),
  };
}

// ---------- drive-all ----------
async function driveAll(opts) {
  const port = Number(opts.port);
  const runId = opts.label ?? new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.resolve(opts.out ?? path.join(HOME, "runs", runId));
  mkdirSync(outDir, { recursive: true });
  const cov = await coverage();
  const selected = opts.features ? opts.features.split(",").map((s) => s.trim()) : cov.mapped;
  const doctor = await runDoctor(port, { playwrightFrom: opts["playwright-from"] });
  const instance = doctor.instance;
  const report = {
    schema: "verify-blueprint/report@1",
    label: opts.label ?? null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    revision: instance
      ? {
          commit: instance.commit,
          branch: instance.branch,
          dirty: instance.dirty,
          buildId: instance.buildId,
          mode: instance.mode,
        }
      : revision(),
    baseUrl: instance?.baseUrl ?? null,
    outDir,
    doctor,
    coverage: cov,
    partial: Boolean(opts.features),
    watchWallet: null,
    summary: null,
    features: [],
  };
  const write = () => writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);

  const unknown = selected.filter((id) => !cov.mapped.includes(id));
  if (!doctor.ok || unknown.length) {
    const reason = !doctor.ok
      ? `doctor failed: ${doctor.checks
          .filter((c) => !c.ok)
          .map((c) => `${c.name} (${c.detail})`)
          .join("; ")}`
      : `not in the feature map: ${unknown.join(", ")}`;
    report.features = selected.map((id) => ({ id, status: "fail", reason, steps: [], screenshots: [] }));
  } else {
    const { runJourneys } = await import("./journeys.mjs");
    const pw = loadPlaywright(opts["playwright-from"]);
    await runJourneys({
      chromium: pw.chromium,
      baseUrl: instance.baseUrl,
      logFile: instance.logFile,
      outDir,
      ids: selected,
      report,
      watchAddress: opts["watch-address"],
      country: opts.country,
      api: morphoApiTarget(envPresence().env),
      onProgress: write,
    });
  }
  if (doctor.ok && report.features.some((f) => f.status === "fail")) {
    const quota = await probeQuota(morphoApiTarget(envPresence().env));
    report.quotaAfterRun = { status: quota.status, detail: quota.detail };
    if (quota.limited) {
      for (const f of report.features) {
        if (f.status === "fail" && f.serverErrors?.some((e) => !e.url.startsWith("/api/rpc/"))) {
          f.quotaLimited = true;
          f.reason = `${f.reason} (maybe the Core REST quota, which ran out during the run: rerun after the window resets)`;
        }
      }
    }
  }
  const withStatus = (status) => report.features.filter((f) => f.status === status);
  const failed = withStatus("fail");
  const inconclusive = withStatus("inconclusive");
  const mapGaps = cov.withoutJourney.length + cov.withoutMapEntry.length;
  report.summary = {
    total: report.features.length,
    passed: withStatus("pass").length,
    failed: failed.length,
    inconclusive: inconclusive.map((f) => f.id),
    quotaLimited: failed.filter((f) => f.quotaLimited).map((f) => f.id),
    rateLimited: report.features.filter((f) => f.rateLimited?.length).map((f) => f.id),
    mapGaps,
    ok: report.features.length > 0 && withStatus("pass").length === report.features.length && mapGaps === 0,
  };
  report.finishedAt = new Date().toISOString();
  write();
  const reasons = (features) => features.map((f) => ({ id: f.id, reason: f.reason }));
  const code = report.summary.ok ? 0 : failed.length || mapGaps || !report.features.length ? 1 : 3;
  out(
    {
      ok: report.summary.ok,
      report: path.join(outDir, "report.json"),
      revision: report.revision,
      summary: report.summary,
      failed: reasons(failed),
      inconclusive: reasons(inconclusive),
    },
    code,
  );
}

// ---------- cleanup ----------
async function cleanup(opts) {
  const dir = path.join(HOME, "instances");
  const ports = opts.all
    ? (existsSync(dir) ? readdirSync(dir) : [])
        .filter((f) => f.startsWith(`${REPO_KEY}-`) && f.endsWith(".json"))
        .map((f) => Number(f.slice(REPO_KEY.length + 1, -5)))
    : [Number(opts.port)];
  const stopped = [];
  for (const port of ports) {
    const state = readState(port);
    if (!state) continue;
    if (alive(state.pid)) {
      try {
        process.kill(-state.pid, "SIGTERM");
      } catch {}
      for (let i = 0; i < 50 && alive(state.pid); i++) await new Promise((r) => setTimeout(r, 100));
      if (alive(state.pid)) {
        try {
          process.kill(-state.pid, "SIGKILL");
        } catch {}
      }
    }
    rmSync(statePath(port), { force: true });
    stopped.push({ port, pid: state.pid, stillAlive: alive(state.pid), portFree: await portFree(port) });
  }
  const runs = path.join(HOME, "runs");
  out({ ok: stopped.every((s) => !s.stillAlive), stopped, evidenceKept: existsSync(runs) ? runs : null });
}

// ---------- main ----------
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string", default: String(process.env.VERIFY_BLUEPRINT_PORT ?? DEFAULT_PORT) },
    mode: { type: "string", default: "prod" },
    "skip-build": { type: "boolean", default: false },
    features: { type: "string" },
    out: { type: "string" },
    label: { type: "string" },
    "watch-address": { type: "string" },
    country: { type: "string", default: "FR" },
    "playwright-from": { type: "string" },
    all: { type: "boolean", default: false },
  },
});

const commands = {
  setup: () => setup(),
  launch: () => launch(values),
  doctor: async () => out(await runDoctor(Number(values.port), { playwrightFrom: values["playwright-from"] })),
  features: async () => {
    const cov = await coverage();
    out({ ok: cov.withoutJourney.length === 0 && cov.withoutMapEntry.length === 0, ...cov });
  },
  "drive-all": () => driveAll(values),
  cleanup: () => cleanup(values),
};
const command = positionals[0];
if (!commands[command])
  fail(`unknown command ${command ?? "(none)"}`, `use one of: ${Object.keys(commands).join(", ")}`);
await commands[command]();
