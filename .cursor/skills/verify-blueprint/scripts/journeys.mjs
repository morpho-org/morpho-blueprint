// Journeys for every feature-map entry in ../features/. Each journey drives the app the way a user
// does and records each action with the state it produced. A journey fails on its first unmet
// expectation, on an uncaught page error, on the app's error boundary or on a same-origin 5xx.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const STEP_TIMEOUT = 60_000;
const SPARK_USDC_BASE = {
  chainId: 8453,
  address: "0x7BfA7C4f149E7415b73bdeDfe609237e29CBF34A",
  name: "Spark USDC Vault",
};
const STEAKHOUSE_USDC = { chainId: 1, address: "0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB", name: "Steakhouse USDC" };
const STEAKHOUSE_HIGH_YIELD_V2 = {
  chainId: 1,
  address: "0xbeeff2C5bF38f90e3482a8b19F12E5a6D2FCa757",
  name: "Steakhouse High Yield USDC",
};
const GAUNTLET_FRONTIER_V2 = {
  chainId: 8453,
  address: "0x1deEfABEe758AAbdC29a542B24ca3b75aFD56765",
  name: "Gauntlet USDC Frontier",
};
const VAULT = `/v0/vaults-v1/${STEAKHOUSE_USDC.chainId}:${STEAKHOUSE_USDC.address}`;
const MAINNET_USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const CHAIN_IDS = [1, 8453, 137, 130, 747474, 42161, 480, 999];
const WALLET_NAME = "Verify Watch Wallet";
// Served only on Vercel; a local server answers 404 for them.
const VERCEL_ONLY = [/\/_vercel\/insights\//, /\/_vercel\/speed-insights\//];

const flat = (text) => text.replace(/\s+/g, " ").trim();
// NumberFlow exposes each digit separately, so "$1.2M" reads "$ 1 . 2 M".
const digits = (text) => text.replace(/(?<=[\d$.,]) (?=[\d.,%KMB])/g, "");
const SCALES = { K: 1e3, M: 1e6, B: 1e9 };
function parseAmount(text) {
  const match = /([\d.,]+)\s*([KMB])?/.exec(digits(text));
  if (!match) return null;
  return Number(match[1].replace(/,/g, "")) * (SCALES[match[2]] ?? 1);
}
// How far a figure shown with two decimals can be from its value: $999.78K stands for $5 either way. A cent at least.
const roundingOf = (shown) => Math.max(0.005 * (SCALES[shown.at(-1)] ?? 1), 0.01);
// Two decimals exactly: under 10K, a table cell's "$3,273.26 3,273.88" loses the space between its figures.
const usd = (text) => /\$[\d,]+\.\d{2}[KMB]?/.exec(digits(text))?.[0] ?? null;
const NONZERO_USD = /\$(?:0\.\d*[1-9]|[1-9])/;
const formatUsd = (value) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

async function waitForText(locator, pattern, timeout = STEP_TIMEOUT) {
  const deadline = Date.now() + timeout;
  let last = "";
  while (Date.now() < deadline) {
    // NumberFlow draws digits inside a shadow root that innerText skips; the ARIA snapshot has them.
    const text = await locator.innerText({ timeout: 5_000 }).catch(() => "");
    const aria = await locator.ariaSnapshot({ timeout: 5_000 }).catch(() => "");
    last = digits(flat(`${text} ${aria.replace(/"/g, " ")}`));
    if (pattern.test(last)) return last;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`expected ${pattern} in "${last.slice(0, 200)}"`);
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

// Waits for something the page must show, and names it when it never comes.
async function present(locator, label) {
  await locator
    .first()
    .waitFor()
    .catch(() => {
      throw new Error(`the page shows no ${label}`);
    });
  return locator.first();
}

// The journey could not test the app: the watch address lacks a balance outside the app's control, or a
// service the app depends on failed in a way the app handles by design.
export class JourneyInconclusive extends Error {}

// The server log written since `from` (a byte offset), to see which path a request took on the server.
const serverLogSince = (logFile, from) => (logFile ? readFileSync(logFile).subarray(from).toString("utf8") : "");
const serverLogSize = (logFile) => (logFile ? statSync(logFile).size : 0);

// A table row's cells, read by their column header, so each figure is reported under its own label.
async function readRowCells(row, columns) {
  const headerIndexes = (link, labels) => {
    const article = link.closest("article");
    if (!article) return null;
    const index = (label) => {
      const header = [...article.querySelectorAll("div")].find(
        (el) => !el.closest("a") && el.textContent.trim() === label,
      );
      let cell = header;
      while (cell && cell.parentElement?.children.length !== link.children.length) cell = cell.parentElement;
      return cell ? [...cell.parentElement.children].indexOf(cell) : -1;
    };
    return labels.map(index);
  };
  // The row re-renders while positions load; a detached row has no article, so read it again.
  let indexes = null;
  for (const deadline = Date.now() + STEP_TIMEOUT; !indexes && Date.now() < deadline; ) {
    indexes = await row.evaluate(headerIndexes, Object.keys(columns)).catch(() => null);
    if (!indexes) await new Promise((r) => setTimeout(r, 250));
  }
  expect(indexes, "the row never settled under its table header");
  const cells = {};
  for (const [i, [label, key]] of Object.entries(columns).entries()) {
    expect(indexes[i] >= 0, `no "${label}" column in the table header`);
    cells[key] = usd(await waitForText(row.locator(":scope > *").nth(indexes[i]), /\$\d/));
  }
  return cells;
}

// Retries what a second attempt can fix (the network, a 429, a 5xx), as the app's own client does.
async function coreRest(api, route) {
  let status;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 500 * 3 ** (attempt - 1)));
    const response = await fetch(`${api.base}${route}`, {
      headers: api.key ? { "x-api-key": api.key } : {},
      signal: AbortSignal.timeout(30_000),
    }).catch((error) => ({ ok: false, status: String(error.cause?.code ?? error.message) }));
    if (response.ok) return (await response.json()).data;
    status = response.status;
    if (typeof status === "number" && status < 500 && status !== 429) break;
  }
  throw Object.assign(new Error(`Core REST ${route} answered ${status}`), { status });
}
const nullIfMissing = (error) => {
  if (error.status === 404) return null;
  throw error;
};
const tokenPrice = async (api, chainId, address) =>
  (await coreRest(api, `/v0/tokens/${chainId}:${address}/price`)).price;

// Total Deposits as the app derives it (adapters.ts toRestVaultSummaryBase): Core REST's /state
// total_assets, scaled by the asset's decimals, times its USD price, read from the API the run uses.
// An address is a vault V1 or a vault V2; Core REST answers 404 on the other's route.
async function vaultDepositsUsd(api, { chainId, address }) {
  const id = `${chainId}:${address}`;
  const v1 = await coreRest(api, `/v0/vaults-v1/${id}`).catch(nullIfMissing);
  const root = v1 ?? (await coreRest(api, `/v0/vaults-v2/${id}`));
  const [state, price] = await Promise.all([
    coreRest(api, v1 ? `/v0/vaults-v1/${id}/state` : `/v1/vaults-v2/${id}/state`),
    tokenPrice(api, chainId, root.asset.address).catch(nullIfMissing),
  ]);
  return (Number(state.total_assets) / 10 ** root.asset.decimals) * price;
}

// `loanTokens` keeps each loan token's decimals and price, which many markets share, for one check.
async function marketBorrowsUsd(api, { chainId, id }, loanTokens) {
  const market = `/v0/blue/markets/${chainId}:${id}`;
  const [root, state] = await Promise.all([coreRest(api, market), coreRest(api, `${market}/state`)]);
  const key = `${chainId}:${root.loan_token}`;
  if (!loanTokens.has(key)) {
    const reads = [coreRest(api, `/v0/tokens/${key}`), tokenPrice(api, chainId, root.loan_token).catch(nullIfMissing)];
    loanTokens.set(key, Promise.all(reads));
  }
  const [token, price] = await loanTokens.get(key);
  return (Number(state.total_borrow_assets) / 10 ** token.decimals) * price;
}

// The vaults src/config/index.ts lists, read from its syntax tree: the file imports
// React components, so Node cannot run it. An entry this cannot read fails, never goes unchecked.
function configuredVaults() {
  const require = createRequire(import.meta.url);
  const ts = require("typescript");
  const chains = require("viem/chains");
  const file = path.resolve(SCRIPTS, "../../../../src/config/index.ts");
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const prop = (object, name) => object.properties.find((p) => p.name?.getText() === name)?.initializer;
  let list;
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === "supportedVaults") list = node.initializer;
    else ts.forEachChild(node, visit);
  };
  visit(source);
  expect(list?.properties?.length, "no supportedVaults in src/config/index.ts");
  return list.properties.flatMap((entry) => {
    const name = /^\[(\w+)\.id\]$/.exec(entry.name?.getText())?.[1];
    // A chain viem does not name the same way is defined in custom-chains/<name>.ts.
    const chainId =
      name && (chains[name] ?? require(path.join(path.dirname(file), "custom-chains", `${name}.ts`))[name])?.id;
    expect(
      chainId && entry.initializer?.elements,
      `cannot read supportedVaults entry ${flat(entry.getText()).slice(0, 60)}`,
    );
    return entry.initializer.elements.map((vault) => {
      const address = vault.properties && /0x[0-9a-fA-F]{40}/.exec(prop(vault, "address")?.getText())?.[0];
      const protocol = vault.properties && /\.MorphoV([12])$/.exec(prop(vault, "protocol")?.getText())?.[1];
      const isHidden = vault.properties && (prop(vault, "isHidden")?.getText() ?? "false");
      expect(
        address && protocol && /^(true|false)$/.test(isHidden),
        `cannot read the configured vault ${flat(vault.getText()).slice(0, 100)}`,
      );
      return { chainId, address, version: `v${protocol}`, isHidden: isHidden === "true" };
    });
  });
}

// The markets a vault can hold, as the app picks the ones Borrow lists (getVaultMarketIds.ts).
async function vaultMarkets(api, { chainId, address, version }) {
  const { allocations } = await coreRest(api, `/v0/vaults-${version}/${chainId}:${address}/allocations`);
  if (version === "v1") return allocations.flatMap((row) => (row.withdraw_queue_index == null ? [] : [row.market_id]));
  const inner = allocations.flatMap(({ target }) =>
    target.vault_address
      ? [vaultMarkets(api, { chainId, address: target.vault_address, version: target.type.replace("vault_", "") })]
      : [],
  );
  const caps = allocations.flatMap((adapter) => adapter.caps).filter((cap) => cap.cap_type === "market_v1");
  const usable = caps.filter((cap) => Number(cap.absolute_cap) > 0 || Number(cap.allocated_assets) > 0);
  return [...usable.map((cap) => cap.market_id), ...(await Promise.all(inner)).flat()];
}

// Every market with collateral that a configured vault can hold, as its Borrow row links it. Borrow lists
// a hidden vault's markets too.
async function expectedMarketLinks(api, listed) {
  const vaults = configuredVaults();
  const markets = await Promise.all(
    vaults.map(async (vault) => (await vaultMarkets(api, vault)).map((id) => ({ chainId: vault.chainId, id }))),
  );
  const links = new Map(markets.flat().map((market) => [`/borrow/${market.chainId}/${market.id}`, market]));
  // An idle market has no collateral and no row; only an unlisted one needs the read.
  for (const [href, { chainId, id }] of links) {
    if (listed.includes(href)) continue;
    const { collateral_token } = await coreRest(api, `/v0/blue/markets/${chainId}:${id}`);
    if (/^0x0+$/.test(collateral_token)) links.delete(href);
  }
  return [...links.keys()];
}

function expectListed(expected, links, what) {
  const listed = links.map((href) => href.toLowerCase());
  const missing = expected.filter((href) => !listed.includes(href.toLowerCase()));
  expect(
    expected.length > 0 && missing.length === 0,
    `the table misses ${missing.length} of ${expected.length} ${what}: ${missing.slice(0, 3).join(", ")}`,
  );
  return expected.length;
}

const DEPOSITS_TOLERANCE = 0.01;

// A page's total against the sum, over every row of its table, of what Core REST holds for that row.
async function checkTotal(label, shown, links, readUsd) {
  const rows = links.map((href) => href.split("/").slice(-2));
  let expected = 0;
  for (let i = 0; i < rows.length; i += 8) {
    const batch = await Promise.all(rows.slice(i, i + 8).map(([chainId, id]) => readUsd(chainId, id)));
    expected += batch.reduce((sum, value) => sum + value, 0);
  }
  expect(
    expected > 0 && near(parseAmount(shown), expected),
    `${label} ${shown} is not the ${formatUsd(expected)} Core REST has for the ${rows.length} rows`,
  );
  return formatUsd(expected);
}

// The oldest a page's figure gets: the page is cached for a minute and can be rendered from a Core REST
// answer up to five minutes old (the root layout's revalidate). The last minute is for rendering.
const PAGE_MAX_AGE = 7 * 60_000;

// Available liquidity on a page of a USDC vault against the withdrawable_assets of its Core REST /state.
// It can move by millions while the page is cached, so a difference counts only once the page has refreshed.
async function checkLiquidity(t, { chainId, address }, stateRoute) {
  let first;
  for (const deadline = Date.now() + PAGE_MAX_AGE; ; await t.page.waitForTimeout(10_000)) {
    const shown = usd(await waitForText(t.page.getByRole("button", { name: /^Available liquidity/ }), /\$\d/));
    const [state, price] = await Promise.all([coreRest(t.api, stateRoute), tokenPrice(t.api, chainId, MAINNET_USDC)]);
    const withdrawable = (Number(state.withdrawable_assets) / 1e6) * price;
    if (near(parseAmount(shown), withdrawable)) return first ? `${shown} (${first} before the page refreshed)` : shown;
    first ??= shown;
    expect(
      Date.now() < deadline,
      `Available liquidity ${shown} is not Core REST's withdrawable_assets x price (${formatUsd(withdrawable)}), even after the page refreshed`,
    );
    await openFresh(t, `/earn/${chainId}/${address}`);
  }
}

// Available to Borrow against Core REST's /liquidity, with what the Public Allocator can move in when it has a vault to
// take it from. That can dwarf the market, so a price that moved by 0.01% while the page was cached is more than
// `slack`: as above, a difference counts only once the page has refreshed.
async function checkAvailableToBorrow(t, { chainId, id, loanToken, decimals }, slack) {
  const market = `/v0/blue/markets/${chainId}:${id}`;
  let first;
  for (const deadline = Date.now() + PAGE_MAX_AGE; ; await t.page.waitForTimeout(10_000)) {
    const metric = t.page.getByRole("button", { name: /^Available to Borrow/ }).first();
    const shown = usd(await waitForText(metric, /\$\d/));
    const [liquidity, vaults, price] = await Promise.all([
      coreRest(t.api, `${market}/liquidity`),
      coreRest(t.api, `${market}/public-allocator-vaults`).catch(nullIfMissing),
      tokenPrice(t.api, chainId, loanToken),
    ]);
    const movedIn = vaults?.length ? Number(liquidity.reallocatable_liquidity ?? 0) : 0;
    const expected = ((Number(liquidity.market_liquidity) + movedIn) / 10 ** decimals) * price;
    if (Math.abs(parseAmount(shown) - expected) <= slack + roundingOf(shown))
      return first ? `${shown} (${first} before the page refreshed)` : shown;
    first ??= shown;
    expect(
      Date.now() < deadline,
      `Available to Borrow ${shown} is not Core REST's ${formatUsd(expected)}, even after the page refreshed`,
    );
    await openFresh(t, `/borrow/${chainId}/${id}`);
  }
}

async function checkTotalDeposits(api, vault, shown) {
  expect(shown, "no Total Deposits figure to check");
  const expected = await vaultDepositsUsd(api, vault);
  const drift = Math.abs(parseAmount(shown) - expected) / expected;
  const evidence = {
    core_rest_total_deposits: formatUsd(expected),
    drift: `${(drift * 100).toFixed(2)}%`,
  };
  expect(
    drift <= DEPOSITS_TOLERANCE,
    `Total Deposits ${shown} is ${evidence.drift} off Core REST /state total_assets x price (${evidence.core_rest_total_deposits}, ${api.kind})`,
  );
  return evidence;
}

// A shown figure against its source: 1%, or a cent, since amounts show two decimals.
const near = (shown, expected) => Math.abs(shown - expected) <= Math.max(DEPOSITS_TOLERANCE * expected, 0.01);

// A shown rate against Core REST's native average, within 0.1 point. Merkl rewards, which Core REST does
// not have, move the shown rate and add a sparkles icon; with them only a zero is refused.
async function checkRate(metric, native) {
  const [, minus, value] = /(-\s?)?([\d.]+)%/.exec(await waitForText(metric, /\d%/));
  const shown = Number(value) * (minus ? -1 : 1);
  const rewards = (await metric.locator("svg").count()) > 0;
  expect(
    rewards ? shown !== 0 : Math.abs(shown - native * 100) <= 0.1,
    `the shown rate is ${shown}%, Core REST has ${(native * 100).toFixed(2)}%${rewards ? " before rewards" : ""}`,
  );
  return `${shown}%`;
}

// The fees under Vault Info against Core REST's, in percent, to the two decimals shown.
async function checkFees(page, fees) {
  const shown = {};
  for (const [label, expected] of Object.entries(fees)) {
    const metric = await present(page.getByRole("button", { name: new RegExp(`^${label}`) }), `"${label}" metric`);
    await metric.scrollIntoViewIfNeeded();
    const [, fee] = /([\d.]+)%/.exec(await waitForText(metric, /\d%/));
    expect(Math.abs(Number(fee) - expected) <= 0.011, `${label} is ${fee}%, Core REST has ${expected.toFixed(2)}%`);
    shown[label] = `${fee}%`;
  }
  return shown;
}

// Before a page's figures are compared with live reads. Next answers an expired page once more from its
// cache, however old, while it renders a new one, so wait until the cached copy is current.
async function refreshCached(t, route) {
  const url = `${t.baseUrl}${route}`;
  for (const deadline = Date.now() + STEP_TIMEOUT; Date.now() < deadline; await t.page.waitForTimeout(500)) {
    const response = await t.page.request.get(url, { failOnStatusCode: false });
    if (response.headers()["x-nextjs-cache"] !== "STALE") break;
  }
}

async function openFresh(t, route) {
  await refreshCached(t, route);
  await t.page.goto(`${t.baseUrl}${route}`);
}

// Every row link of a table, page by page, then back to the first page.
async function allRowLinks(page, rows) {
  const links = [];
  const pager = page.locator("main").getByText(/^\d+ of \d+$/);
  const read = async () => links.push(...(await rows.evaluateAll((all) => all.map((a) => a.getAttribute("href")))));
  await read();
  const last = (await pager.count()) ? Number((await pager.innerText()).split(" of ")[1]) : 1;
  const turn = async (side, to) => {
    await pager.locator(`xpath=${side}-sibling::button`).click();
    await pager.filter({ hasText: new RegExp(`^${to} of`) }).waitFor();
  };
  for (let at = 2; at <= last; at++) {
    await turn("following", at);
    await read();
  }
  for (let at = last - 1; at >= 1; at--) await turn("preceding", at);
  return links;
}

function expectSameRows(shown, expected) {
  const missing = expected.filter((href) => !shown.includes(href));
  expect(
    expected.length > 0 && missing.length === 0 && shown.length === expected.length,
    `the filter shows ${shown.length} rows, the unfiltered table has ${expected.length} on Base (missing ${missing.slice(0, 3).join(", ") || "none"})`,
  );
}

// The "Supplied <before> <after>" preview: before is what the address holds on chain, after differs by the
// typed amount. Each figure is read from its own element: joined in one text, "3,273.88 3,373.88" loses its space.
async function checkPositionPreview(panel, held, change, slack = 0.01) {
  const figures = panel.getByText("Supplied", { exact: true }).locator("xpath=..").locator("number-flow-react");
  // Cents throughout: every holder stays below 9,999, where the app starts to round. The app's position comes
  // from Core REST, so it can trail the chain by a few cents of interest.
  let shown = [];
  for (const deadline = Date.now() + STEP_TIMEOUT; Date.now() < deadline; await panel.page().waitForTimeout(250)) {
    const texts = await Promise.all((await figures.all()).map((figure) => figure.ariaSnapshot().catch(() => "")));
    shown = texts.map((text) => parseAmount(flat(text)));
    const [before, after] = shown;
    if (shown.length === 2 && Math.abs(before - held) <= 0.05 && Math.abs(after - before - change) <= slack + 1e-6)
      return { supplied_before: before, supplied_after: after };
  }
  throw new Error(
    `the preview shows Supplied ${shown.join(" -> ")}; the address holds ${held.toFixed(2)} on chain and ${change} was typed`,
  );
}

const short = (address) => `${address.slice(0, 4)}...${address.slice(-4)}`;

// A read through the app's own /api/rpc, the route the watch wallet reads through: if it fails, the app does.
// The route leaves retries to its client, so a 5xx or 429 is retried twice with backoff, as viem's client does.
async function rpc(baseUrl, chainId, method, params) {
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 500 * 3 ** (attempt - 1)));
    response = await fetch(`${baseUrl}/api/rpc/${chainId}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(30_000),
    }).catch((error) => ({ ok: false, status: String(error.cause?.code ?? error.message), json: async () => null }));
    if (response.ok || (typeof response.status === "number" && response.status < 500 && response.status !== 429)) break;
  }
  const body = await response.json().catch(() => null);
  expect(
    response.ok && typeof body?.result === "string",
    `the app's /api/rpc/${chainId} could not read ${method}: ${response.status} ${JSON.stringify(body?.error ?? body)?.slice(0, 200)}`,
  );
  return body.result;
}

// What an address holds on Base, read on chain through the app's RPC proxy. Read-only. With `needs`, it
// stops at the first balance that falls short and leaves the unread ones null, to spare the RPC while scanning.
async function readWatchBalances(baseUrl, address, needs = null) {
  const call = async (to, data) => BigInt(await rpc(baseUrl, 8453, "eth_call", [{ to, data }, "latest"]));
  const holder = address.slice(2).toLowerCase().padStart(64, "0");
  const balances = { address, isContract: null, baseUsdc: null, baseEth: null, sparkUsdc: null };
  const fallsShort = (key) =>
    needs && (key === "isContract" ? needs.eoa && balances.isContract : balances[key] < (needs[key] ?? 0));
  balances.isContract = (await rpc(baseUrl, 8453, "eth_getCode", [address, "latest"])) !== "0x";
  if (fallsShort("isContract")) return balances;
  balances.baseUsdc = Number(await call(BASE_USDC, `0x70a08231${holder}`)) / 1e6;
  if (fallsShort("baseUsdc")) return balances;
  balances.baseEth = Number(BigInt(await rpc(baseUrl, 8453, "eth_getBalance", [address, "latest"]))) / 1e18;
  if (fallsShort("baseEth")) return balances;
  const shares = await call(SPARK_USDC_BASE.address, `0x70a08231${holder}`);
  const spark =
    shares > 0n ? await call(SPARK_USDC_BASE.address, `0x07a2d13a${shares.toString(16).padStart(64, "0")}`) : 0n;
  balances.sparkUsdc = Number(spark) / 1e6;
  return balances;
}

// What each journey's watch address must hold on Base: the USDC it types, its Spark USDC position and
// gas. Never lower these to get a pass; pick or pass a funded address. Up to 9,999 the preview shows cents;
// above, it rounds to 10 and would hide a wrong amount, so a position stays below that with the 100 the
// deposit adds.
const SPARK_MAX_HELD = 9800;
const NEEDS = {
  walletConnect: { eoa: true, sparkUsdc: 0.01 },
  deposit: { eoa: true, baseUsdc: 100, baseEth: 0.001, sparkUsdcBelow: SPARK_MAX_HELD },
  withdraw: { eoa: true, sparkUsdc: 50, baseEth: 0.001, sparkUsdcBelow: SPARK_MAX_HELD },
  apiRoutes: { sparkUsdc: 0.01 },
};
const describeNeeds = (needs) =>
  `${needs.eoa ? "an EOA" : "an address"} holding ${[
    needs.baseUsdc && `${needs.baseUsdc} USDC`,
    needs.baseEth && `${needs.baseEth} ETH`,
    needs.sparkUsdc && `${needs.sparkUsdc} USDC in Spark`,
    needs.sparkUsdcBelow && `less than ${needs.sparkUsdcBelow} USDC in Spark`,
  ]
    .filter(Boolean)
    .join(", ")} on Base`;
const describeBalances = (b) =>
  `${short(b.address)}: ${[
    b.isContract && "a contract",
    b.baseUsdc !== null && `${b.baseUsdc.toFixed(2)} USDC`,
    b.baseEth !== null && `${b.baseEth.toFixed(4)} ETH`,
    b.sparkUsdc !== null && `${b.sparkUsdc.toFixed(2)} USDC in Spark`,
  ]
    .filter(Boolean)
    .join(", ")}`;
const meets = (b, needs) =>
  !(needs.eoa && b.isContract) &&
  b.baseUsdc >= (needs.baseUsdc ?? 0) &&
  b.baseEth >= (needs.baseEth ?? 0) &&
  b.sparkUsdc >= (needs.sparkUsdc ?? 0) &&
  b.sparkUsdc < (needs.sparkUsdcBelow ?? Number.POSITIVE_INFINITY);
function unionNeeds(list) {
  const union = {};
  for (const needs of list) {
    for (const [key, value] of Object.entries(needs)) {
      union[key] = key === "eoa" ? Boolean(union[key] || value) : Math.max(union[key] ?? 0, value);
    }
  }
  return union;
}

// The watch address: --watch-address as given, or the first Spark USDC depositor on Core REST that
// holds what every selected journey needs. Never a key: the wallet is watch-only. Each journey reads
// the balances again before it connects.
async function resolveWatchAddress(baseUrl, requested, api, needs) {
  if (requested) {
    expect(/^0x[0-9a-fA-F]{40}$/.test(requested), `--watch-address ${requested} is not an address`);
    return { ...(await readWatchBalances(baseUrl, requested)), source: "--watch-address" };
  }
  // Largest first, so the depositors small enough for the preview to show cents start well down the list.
  const positions = await coreRest(
    api,
    `/v0/vaults-v1/${SPARK_USDC_BASE.chainId}:${SPARK_USDC_BASE.address}/positions?limit=1000`,
  );
  const checked = [];
  for (const position of positions) {
    const held = Number(position.assets) / 1e6;
    if (held < (needs.sparkUsdc ?? 0) || held >= (needs.sparkUsdcBelow ?? Number.POSITIVE_INFINITY)) continue;
    const candidate = await readWatchBalances(baseUrl, position.user_address, needs);
    checked.push(candidate);
    if (meets(candidate, needs)) {
      return {
        ...candidate,
        source: "first Spark USDC depositor on Core REST that qualifies",
        candidatesChecked: checked.length,
      };
    }
  }
  const first = checked.slice(0, 3).map(describeBalances).join("; ");
  throw Object.assign(
    new JourneyInconclusive(
      `no Spark USDC depositor is ${describeNeeds(needs)} (checked ${checked.length}, first ${first}); pass a funded --watch-address`,
    ),
    { checked },
  );
}

// Before a journey connects: the watch address still holds what this journey needs, read on chain.
async function checkWatchBalances(t, needs) {
  const balances = await readWatchBalances(t.baseUrl, t.watch.address);
  t.balances = balances;
  if (!meets(balances, needs)) {
    throw new JourneyInconclusive(`the watch address must be ${describeNeeds(needs)} (${describeBalances(balances)})`);
  }
  return balances;
}

// The V2 journeys act on one vault each, so each needs a holder of that vault, not the Spark one: the first
// depositor on Core REST that is an EOA holding the USDC the journey types and more than it withdraws. Up to
// 9,999 the app shows cents; above, it rounds to 10 and would hide a wrong amount.
const V2_AMOUNT = 10;
const V2_MAX_HELD = 9900;
async function resolveV2Holder(baseUrl, api, vault) {
  const usdc = vault.chainId === 1 ? MAINNET_USDC : BASE_USDC;
  const positions = await coreRest(api, `/v0/vaults-v2/${vault.chainId}:${vault.address}/positions?limit=1000`);
  const latest = (method, params) => rpc(baseUrl, vault.chainId, method, [...params, "latest"]);
  let checked = 0;
  for (const { user_address: address, assets } of positions) {
    if (Number(assets) < 2 * V2_AMOUNT * 1e6 || Number(assets) >= V2_MAX_HELD * 1e6) continue;
    checked++;
    if ((await latest("eth_getCode", [address])) !== "0x") continue;
    const holder = address.slice(2).toLowerCase().padStart(64, "0");
    const balance = async (to) => BigInt(await latest("eth_call", [{ to, data: `0x70a08231${holder}` }]));
    const wallet = Number(await balance(usdc)) / 1e6;
    if (wallet < V2_AMOUNT) continue;
    const shares = (await balance(vault.address)).toString(16).padStart(64, "0");
    const held = Number(BigInt(await latest("eth_call", [{ to: vault.address, data: `0x07a2d13a${shares}` }]))) / 1e6;
    if (held >= 2 * V2_AMOUNT && held < V2_MAX_HELD) return { address, chainId: vault.chainId, usdc: wallet, held };
  }
  throw new JourneyInconclusive(
    `none of the ${checked} ${vault.name} depositors checked is an EOA holding ${V2_AMOUNT} USDC and ${2 * V2_AMOUNT} to ${V2_MAX_HELD} USDC in the vault`,
  );
}

// ---------- journeys ----------

async function earnVaultList(t) {
  const { page } = t;
  const rows = page.locator('main article a[href^="/earn/"]');
  let total = 0;
  let links = [];
  await t.step(
    "Open the app root",
    "/ redirects to /earn and shows the vault table; Total supplied is what Core REST has for its vaults",
    async () => {
      await refreshCached(t, "/earn");
      await page.goto(`${t.baseUrl}/`);
      await page.waitForURL("**/earn");
      await page.getByRole("heading", { level: 1, name: "Earn" }).waitFor();
      await rows.first().waitFor();
      total = await rows.count();
      expect(total >= 2, `expected at least 2 vault rows, saw ${total}`);
      const supplied = usd(await waitForText(page.getByRole("button", { name: /^Total supplied/ }), /\$\d/));
      let listed = 0;
      for (const row of await rows.all()) {
        const { deposits } = await readRowCells(row, { "Total Deposits": "deposits" });
        listed += parseAmount(deposits);
      }
      expect(
        listed > 0 && parseAmount(supplied) >= listed * (1 - DEPOSITS_TOLERANCE),
        `Total supplied ${supplied} is less than the ${formatUsd(listed)} the first ${total} rows add up to`,
      );
      links = await allRowLinks(page, rows);
      const configured = expectListed(
        configuredVaults().flatMap((vault) => (vault.isHidden ? [] : [`/earn/${vault.chainId}/${vault.address}`])),
        links,
        "vaults src/config/index.ts lists",
      );
      const core_rest_total = await checkTotal("Total supplied", supplied, links, (chainId, address) =>
        vaultDepositsUsd(t.api, { chainId, address }),
      );
      return {
        rows: links.length,
        configured,
        total_supplied: supplied,
        first_page_deposits: formatUsd(listed),
        core_rest_total,
      };
    },
  );
  await t.shot("earn-list");
  await t.step("Filter by chain", "choose Base in All Chains; exactly the Base vaults remain", async () => {
    await page.getByRole("button", { name: "All Chains" }).click();
    await page.getByRole("option", { name: /^Base/ }).click();
    await page.keyboard.press("Escape");
    await page.waitForURL(/chains=Base/);
    let subtitles = [];
    for (const deadline = Date.now() + STEP_TIMEOUT; Date.now() < deadline; await page.waitForTimeout(250)) {
      subtitles = (await rows.locator("p").allInnerTexts()).map(flat);
      if (subtitles.length > 0 && subtitles.every((s) => /• Base$/.test(s))) break;
    }
    const offChain = subtitles.filter((s) => !/• Base$/.test(s));
    expect(
      subtitles.length > 0 && offChain.length === 0,
      `rows from other chains: ${offChain.join(", ") || "none listed"}`,
    );
    const shown = await allRowLinks(page, rows);
    expectSameRows(
      shown,
      links.filter((href) => href.startsWith("/earn/8453/")),
    );
    return `${shown.length} rows shown (of ${links.length} before), all "• Base"`;
  });
  await t.shot("earn-filtered-base");
  await t.step("Open a vault from the list", "click Spark USDC Vault; its page opens", async () => {
    await rows.filter({ hasText: SPARK_USDC_BASE.name }).first().click();
    await page.waitForURL(`**/earn/${SPARK_USDC_BASE.chainId}/${SPARK_USDC_BASE.address}`);
    await page.getByRole("heading", { level: 1, name: SPARK_USDC_BASE.name }).waitFor();
    return page.url().replace(t.baseUrl, "");
  });
  await t.shot("vault-opened");
}

// The Core REST average behind each range of the APY chart. All is the range the chart opens on, so it comes last.
const APY_LOOKBACKS = { "1M": "thirty_days", "1W": "seven_days", "3M": "ninety_days", All: "inception" };

async function vaultPage(t) {
  const { page } = t;
  const main = page.locator("main");
  let total = 0;
  await t.step(
    "Open a vault page",
    "/earn/1/<Steakhouse USDC> shows its header and key metrics, and they match Core REST",
    async () => {
      await openFresh(t, `/earn/${STEAKHOUSE_USDC.chainId}/${STEAKHOUSE_USDC.address}`);
      await page.getByRole("heading", { level: 1, name: STEAKHOUSE_USDC.name }).waitFor();
      await waitForText(main, /Chain: Ethereum/);
      const available_liquidity = await checkLiquidity(t, STEAKHOUSE_USDC, `${VAULT}/state`);
      const deposits = await waitForText(page.getByRole("button", { name: /^Total deposits/ }), /\$\d/);
      const total_deposits = usd(deposits.replace(/^Total deposits/, ""));
      const evidence = await checkTotalDeposits(t.api, STEAKHOUSE_USDC, total_deposits);
      total = parseAmount(total_deposits);
      const { apy } = await coreRest(t.api, `${VAULT}/apy-averages?lookback=one_day`);
      return {
        total_deposits,
        ...evidence,
        available_liquidity,
        net_apy_1d: await checkRate(page.getByRole("button", { name: /^Net APY \(1d\)/ }).first(), apy),
      };
    },
  );
  await t.shot("vault-metrics");
  await t.step(
    "Read the charts and allocation",
    "Deposits and APY charts render; the exposure table links every market the vault supplies",
    async () => {
      await page.getByRole("heading", { name: "Deposits" }).waitFor();
      await page.getByRole("heading", { name: "APY", exact: true }).waitFor();
      const charts = await page.getByRole("application").count();
      expect(charts >= 2, `expected 2 charts, saw ${charts}`);
      const markets = main.locator('a[href^="/borrow/1/"]');
      await markets.first().waitFor();
      const linked = (await allRowLinks(page, markets)).map((href) => href.split("/").at(-1));
      const { allocations } = await coreRest(t.api, `${VAULT}/allocations`);
      const missing = [];
      for (const { market_id, supply_assets, supply_cap, withdraw_queue_index } of allocations) {
        // Under a dollar, a market can come and go between the page's cached read and this one.
        if (Number(supply_assets) < 1e6 || supply_cap === "0" || withdraw_queue_index == null) continue;
        if (linked.includes(market_id)) continue;
        // An idle market has no collateral and no page, so its row has no link.
        const market = await coreRest(t.api, `/v0/blue/markets/${STEAKHOUSE_USDC.chainId}:${market_id}`);
        if (!/^0x0+$/.test(market.collateral_token)) missing.push(market_id);
      }
      expect(missing.length === 0, `the vault supplies ${missing.join(", ")}, which the exposure table does not link`);
      return `${charts} charts, ${linked.length} allocated markets`;
    },
  );
  await t.shot("vault-page");
  await t.step(
    "Read the supply caps",
    "each market's Total Supply tooltip shows the cap and the supply Core REST has, and the difference as what remains",
    async () => {
      const [{ allocations }, price] = await Promise.all([
        coreRest(t.api, `${VAULT}/allocations`),
        tokenPrice(t.api, STEAKHOUSE_USDC.chainId, MAINNET_USDC),
      ]);
      const toUsd = (raw) => (Number(raw) / 1e6) * price;
      const tooltip = page.getByRole("tooltip");
      const read = [];
      for (const row of await main.locator('a[href^="/borrow/1/"]').all()) {
        const id = (await row.getAttribute("href")).split("/").at(-1);
        const allocation = allocations.find(({ market_id }) => market_id === id);
        // A cap of 0 reads "None".
        if (!allocation || allocation.supply_cap === "0") continue;
        // The tooltip closes on the second move outside it: the first could be heading for its content.
        await page.mouse.move(0, 0, { steps: 2 });
        await tooltip.waitFor({ state: "detached" });
        await row.getByRole("button").filter({ hasText: "$" }).hover();
        const text = flat(await tooltip.textContent());
        const [cap, supplied, remaining] = ["Supply Cap", "Total Supplied", "Remaining Capacity"].map((label) => {
          const figure = new RegExp(`${label}\\s*(<?\\$-?[\\d,.]+[KMB]?)`).exec(text)?.[1];
          expect(figure, `the tooltip of ${id} shows no ${label}: "${text}"`);
          return figure;
        });
        expect(
          near(parseAmount(cap), toUsd(allocation.supply_cap)),
          `the Supply Cap of ${id} is ${cap}, Core REST has ${formatUsd(toUsd(allocation.supply_cap))}`,
        );
        // Reallocations move assets between markets, so this tolerance is a share of the vault.
        expect(
          Math.abs(parseAmount(supplied) - toUsd(allocation.supply_assets)) <= DEPOSITS_TOLERANCE * total,
          `the Total Supplied to ${id} is ${supplied}, Core REST has ${formatUsd(toUsd(allocation.supply_assets))}`,
        );
        // All three come from one read, so only their rounding can separate them. Past its cap, a market shows "$-".
        const left = parseAmount(cap) - parseAmount(supplied);
        const shownLeft = parseAmount(remaining) * (remaining.includes("-") ? -1 : 1);
        const rounding = [cap, supplied, remaining].reduce((sum, figure) => sum + roundingOf(figure), 0);
        expect(
          Math.abs(shownLeft - left) <= rounding,
          `the Remaining Capacity of ${id} is ${remaining}, but ${cap} less ${supplied} leaves ${formatUsd(left)}`,
        );
        read.push(`${cap} - ${supplied} = ${remaining}`);
      }
      expect(read.length > 0, "no market in the exposure table has a supply cap");
      return `${read.length} markets: ${read.join(", ")}`;
    },
  );
  await t.shot("vault-supply-cap");
  await page.mouse.move(0, 0, { steps: 2 });
  await t.step("Change the chart range", "choose 1M on the Deposits chart; its x axis redraws", async () => {
    const card = page.locator("article").filter({ has: page.getByRole("heading", { name: "Deposits" }) });
    const chart = card.getByRole("application");
    // The chart is an SVG, which has no innerText.
    const axis = async () => flat(await chart.evaluate((node) => node.textContent ?? ""));
    const before = await axis();
    await card.getByRole("button", { name: "1M", exact: true }).click();
    let after = before;
    for (const deadline = Date.now() + STEP_TIMEOUT; after === before && Date.now() < deadline; ) {
      await page.waitForTimeout(250);
      after = await axis();
    }
    expect(after !== before, `the x axis did not change from "${before}"`);
    return `x axis "${before.slice(0, 50)}" -> "${after.slice(0, 50)}"`;
  });
  await t.shot("vault-chart-1m");
  await t.step("Change the APY range", "on each range, the APY chart's Avg is Core REST's for that range", async () => {
    const card = page.locator("article").filter({ has: page.getByRole("heading", { name: "APY", exact: true }) });
    const averages = {};
    for (const [range, lookback] of Object.entries(APY_LOOKBACKS)) {
      const { apy } = await coreRest(t.api, `${VAULT}/apy-averages?lookback=${lookback}`);
      await card.getByRole("button", { name: range, exact: true }).click();
      let shown = null;
      // The line redraws after the click. Averages over a week or more barely move while the page is cached.
      const matches = () => shown !== null && Math.abs(Number(shown) - apy * 100) <= 0.05;
      for (const deadline = Date.now() + 10_000; !matches() && Date.now() < deadline; await page.waitForTimeout(250))
        shown = /Avg (-?[\d.]+)%/.exec(flat(await card.textContent()))?.[1] ?? null;
      expect(matches(), `on ${range} the chart's Avg is ${shown}%, Core REST has ${(apy * 100).toFixed(2)}%`);
      averages[range] = `${shown}%`;
    }
    return averages;
  });
  await t.shot("vault-apy-average");
  await t.step("Read the fee", "Performance Fee is the one Core REST has", async () => {
    const { fee_wad } = await coreRest(t.api, VAULT);
    return checkFees(page, { "Performance Fee": Number(fee_wad ?? 0) / 1e16 });
  });
  await t.shot("vault-fee");
  await t.step("Follow an allocated market", "click the first exposure row; its market page opens", async () => {
    await main.locator('a[href^="/borrow/1/"]').first().click();
    await page.waitForURL(/\/borrow\/1\/0x[0-9a-f]{64}$/);
    await page.getByText("Market Info").waitFor();
    return page.url().replace(t.baseUrl, "");
  });
  await t.shot("vault-to-market");
}

async function vaultV2Page(t) {
  const { page } = t;
  const { chainId, address, name } = STEAKHOUSE_HIGH_YIELD_V2;
  const id = `${chainId}:${address}`;
  const metric = (label) =>
    present(page.getByRole("button", { name: new RegExp(`^${RegExp.escape(label)}`) }), `"${label}" metric`);
  let total = 0;
  let netApy = 0;
  await t.step(
    "Open a vault V2 page",
    "/earn/1/<Steakhouse High Yield USDC> shows its header, Total deposits, Available liquidity and Net APY, and they match Core REST",
    async () => {
      await openFresh(t, `/earn/${chainId}/${address}`);
      await present(page.getByRole("heading", { level: 1, name }), `"${name}" heading`);
      await waitForText(page.locator("main"), /Chain: Ethereum/);
      await metric("Available liquidity");
      const available_liquidity = await checkLiquidity(t, STEAKHOUSE_HIGH_YIELD_V2, `/v1/vaults-v2/${id}/state`);
      const total_deposits = usd(await waitForText(await metric("Total deposits"), /\$\d/));
      const evidence = await checkTotalDeposits(t.api, STEAKHOUSE_HIGH_YIELD_V2, total_deposits);
      total = parseAmount(total_deposits);
      const { apy } = await coreRest(t.api, `/v1/vaults-v2/${id}/apy-averages?lookback=one_day`);
      const net_apy_1d = await checkRate(await metric("Net APY (1d)"), apy);
      netApy = Number.parseFloat(net_apy_1d);
      return {
        total_deposits,
        ...evidence,
        available_liquidity,
        net_apy_1d,
      };
    },
  );
  await t.shot("vault-v2-metrics");
  await t.step(
    "Read the charts and allocation",
    "Deposits and APY charts render under the deposits and rate Core REST has; the Allocation table has one row per adapter with the assets and share Core REST gives it",
    async () => {
      const headline = async (title, pattern) => {
        const heading = await present(page.getByRole("heading", { name: title, exact: true }), `"${title}" heading`);
        const card = page.locator("article").filter({ has: heading });
        const text = await waitForText(
          await present(card.locator("dl dd"), `headline on the "${title}" chart`),
          pattern,
        );
        return /[\d.,]+[KMB%]?/.exec(text)[0];
      };
      const deposits = await headline("Deposits", /\d/);
      const rate = await headline("APY", /\d%/);
      const charts = await page.getByRole("application").count();
      expect(charts >= 2, `expected 2 charts, saw ${charts}`);
      const [{ allocations }, state, price] = await Promise.all([
        coreRest(t.api, `/v0/vaults-v2/${id}/allocations`),
        coreRest(t.api, `/v1/vaults-v2/${id}/state`),
        tokenPrice(t.api, chainId, MAINNET_USDC),
      ]);
      const held = Number(state.total_assets) / 1e6;
      expect(
        near(parseAmount(deposits), held),
        `the Deposits chart is headed ${deposits}, Core REST has ${formatUsd(held).slice(1)} USDC`,
      );
      // The Net APY metric is checked against Core REST above; the chart shows the same rate, rewards included.
      expect(
        Math.abs(Number.parseFloat(rate) - netApy) <= 0.011,
        `the APY chart is headed ${rate}, the Net APY metric is ${netApy}%`,
      );
      const expected = allocations.map(({ adapter_kind, caps }) => {
        const cap = caps.find(({ cap_type }) => cap_type === "adapter");
        const held = (Number(cap.real_assets ?? cap.allocated_assets) / 1e6) * price;
        return { market: adapter_kind.startsWith("morpho_market"), usd: held, share: (held / total) * 100 };
      });
      // A row has four cells: name, allocation, allocation % and Net APY, one figure in each of the middle two.
      const table = page.locator("article").filter({ hasText: "Vaults / Markets" });
      await present(table, '"Allocation" table');
      const rows = table.locator(
        "xpath=.//*[count(*)=4 and count(*[2]//number-flow-react)=1 and count(*[3]//number-flow-react)=1]",
      );
      await present(rows, 'row in the "Allocation" table');
      const shown = [];
      for (const row of await rows.all()) {
        const cell = (at) => row.locator(":scope > *").nth(at);
        shown.push({
          name: flat(await cell(0).innerText()),
          usd: usd(await waitForText(cell(1), /\$\d/)),
          share: parseAmount(await waitForText(cell(2), /\d%/)),
        });
      }
      const evidence = shown.map((row) => `${row.name} ${row.usd} (${row.share}%)`).join(", ");
      expect(
        shown.length === expected.length,
        `Core REST has ${expected.length} adapters, the table shows ${evidence}`,
      );
      // Reallocations move assets between adapters, so the tolerance is a share of the vault.
      const left = [...shown];
      for (const adapter of expected) {
        const at = left.findIndex(
          (row) =>
            /^Morpho Market Adapter$/.test(row.name) === adapter.market &&
            Math.abs(parseAmount(row.usd) - adapter.usd) <= DEPOSITS_TOLERANCE * total &&
            Math.abs(row.share - adapter.share) <= DEPOSITS_TOLERANCE * 100,
        );
        expect(
          at >= 0,
          `no row for the ${adapter.market ? "market" : "other"} adapter Core REST gives ${formatUsd(adapter.usd)} (${adapter.share.toFixed(2)}%); the table shows ${evidence}`,
        );
        left.splice(at, 1);
      }
      return `${charts} charts, headed ${deposits} USDC and ${rate}; ${evidence}`;
    },
  );
  await page.getByText("Vaults / Markets").scrollIntoViewIfNeeded();
  await t.shot("vault-v2-allocation");
  await t.step("Read the fees", "Performance Fee and Management Fee are the ones Core REST has", async () => {
    const { performance_fee_wad, management_fee_wad } = await coreRest(t.api, `/v0/vaults-v2/${id}`);
    // Core REST serves null for a fee never set, and the management fee as its on-chain rate per second.
    return checkFees(page, {
      "Performance Fee": Number(performance_fee_wad ?? 0) / 1e16,
      "Management Fee": (Number(management_fee_wad ?? 0) * 365 * 24 * 3600) / 1e16,
    });
  });
  await t.shot("vault-v2-fees");
}

async function connectWatchWallet(t) {
  const { page } = t;
  await page.getByRole("banner").getByRole("button", { name: "Connect", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Connect Wallet").waitFor();
  await dialog.getByRole("button", { name: new RegExp(WALLET_NAME) }).click();
  await page
    .getByRole("banner")
    .getByRole("button", { name: short(t.watch.address) })
    .waitFor();
}

async function walletConnect(t) {
  const { page } = t;
  await t.step("Open the wallet list", "Connect opens ConnectKit with the injected wallet listed", async () => {
    await openFresh(t, "/earn");
    await page.getByRole("banner").getByRole("button", { name: "Connect", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Connect Wallet").waitFor();
    await dialog.getByRole("button", { name: new RegExp(WALLET_NAME) }).waitFor();
    return flat(await dialog.innerText()).slice(0, 160);
  });
  await t.shot("connect-modal");
  await t.step("Connect the injected wallet", "choose the watch wallet; the header shows its address", async () => {
    await page
      .getByRole("dialog")
      .getByRole("button", { name: new RegExp(WALLET_NAME) })
      .click();
    await page
      .getByRole("banner")
      .getByRole("button", { name: short(t.watch.address) })
      .waitFor();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    return `header shows ${short(t.watch.address)}`;
  });
  await t.step(
    "See the connected positions",
    "Your deposits shows a non-zero total; My positions lists the Spark USDC vault with the deposit held on chain and a Total Deposits within 1% of Core REST",
    async () => {
      const deposits = await waitForText(page.getByRole("button", { name: /^Your deposits/ }), NONZERO_USD);
      await page.getByRole("tab", { name: "My positions" }).click();
      const row = page.locator('main article a[href^="/earn/"]').filter({ hasText: SPARK_USDC_BASE.name }).first();
      const cells = await readRowCells(row, { "Your Deposits": "your_deposits", "Total Deposits": "total_deposits" });
      const held = t.balances.sparkUsdc * (await tokenPrice(t.api, SPARK_USDC_BASE.chainId, BASE_USDC));
      expect(
        near(parseAmount(cells.your_deposits), held),
        `Your Deposits ${cells.your_deposits} is not the ${formatUsd(held)} the address holds in Spark on chain`,
      );
      return {
        your_deposits_all_vaults: usd(deposits.replace(/^Your deposits/, "")),
        vault: SPARK_USDC_BASE.name,
        ...cells,
        ...(await checkTotalDeposits(t.api, SPARK_USDC_BASE, cells.total_deposits)),
      };
    },
  );
  await t.shot("connected-positions");
  await t.step("Disconnect", "the account modal's Disconnect returns the header to Connect", async () => {
    await page
      .getByRole("banner")
      .getByRole("button", { name: short(t.watch.address) })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Disconnect/ })
      .click();
    await page.getByRole("banner").getByRole("button", { name: "Connect", exact: true }).waitFor();
    return "header shows Connect";
  });
  await t.step(
    "Open the WalletConnect QR",
    "Connect, then Other Wallets shows Scan with Phone and a QR code",
    async () => {
      await page.keyboard.press("Escape");
      await page.getByRole("banner").getByRole("button", { name: "Connect", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Other Wallets" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByText("Scan with Phone").waitFor();
      await dialog.getByRole("button", { name: "Copy to Clipboard" }).waitFor();
      await page.waitForFunction(() => {
        const d = document.querySelector('[role="dialog"]');
        return d && d.querySelectorAll("svg rect, svg path, svg circle").length > 100;
      });
      return "QR code drawn";
    },
  );
  await t.shot("walletconnect-qr");
  await t.step(
    "Copy the pairing URI",
    "Copy to Clipboard yields a WalletConnect v2 pairing URI on the irn relay",
    async () => {
      await page.getByRole("dialog").getByRole("button", { name: "Copy to Clipboard" }).click();
      const uri = await page.evaluate(() => navigator.clipboard.readText());
      expect(/^wc:[0-9a-f]{64}@2\?/.test(uri), `clipboard is not a WalletConnect v2 URI: ${uri.slice(0, 12)}`);
      expect(/relay-protocol=irn/.test(uri), "pairing URI has no irn relay");
      return `wc:${uri.slice(3, 11)}…@2?relay-protocol=irn (key redacted)`;
    },
  );
}

async function openSparkConnected(t) {
  const { page } = t;
  await page.goto(`${t.baseUrl}/earn/${SPARK_USDC_BASE.chainId}/${SPARK_USDC_BASE.address}`);
  await page.getByRole("heading", { level: 1, name: SPARK_USDC_BASE.name }).waitFor();
  await connectWatchWallet(t);
}

async function reviewWithoutSigning(t, panel, { verb, amount, label = "", held }) {
  const { page } = t;
  await t.step(
    `Review and simulate${label && ` the ${label}`}`,
    "Review runs the simulation and opens the Review dialog without signing",
    async () => {
      await panel.getByRole("button", { name: "Review" }).click();
      const dialog = page.getByRole("dialog", { name: "Review" });
      await dialog.waitFor().catch(async (error) => {
        const message = flat(await panel.innerText()).match(/Review (.+)$/)?.[1];
        throw new Error(message ? `simulation failed in the UI: "${message}"` : error.message);
      });
      const text = await waitForText(dialog, new RegExp(`${verb} USDC ${held ? "[\\d,.]+" : `${amount}\\.00`}`));
      if (held) {
        const figure = parseAmount(text.split(`${verb} USDC `)[1]);
        expect(
          Math.abs(figure - held) <= 0.02,
          `the dialog shows ${verb} USDC ${figure}; the address holds ${held.toFixed(2)} on chain`,
        );
      }
      await dialog.getByRole("button", { name: verb, exact: true }).waitFor();
      return text.slice(0, 160);
    },
  );
  await t.shot(`${label.replace(/ /g, "-") || verb.toLowerCase()}-review`);
  await t.step("Leave without signing", "close the dialog; no signing request reached the wallet", async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const blocked = await t.signingAttempts();
    expect(blocked.length === 0, `signing requested: ${blocked.join(", ")}`);
    return `dialog closed, ${(await t.walletLog()).length} wallet requests, 0 signing requests`;
  });
}

async function vaultDeposit(t) {
  const { page } = t;
  const panel = page.getByRole("tabpanel", { name: "Supply" });
  await t.step("Connect on the vault page", "open Spark USDC on Base and connect the watch wallet", async () => {
    await openSparkConnected(t);
    const text = await waitForText(panel, /Available: [\d.,]+[KMB]?/);
    const available = parseAmount(/Available: ([\d.,]+[KMB]?)/.exec(text)[1]);
    expect(
      near(available, t.balances.baseUsdc),
      `${short(t.watch.address)} holds ${t.balances.baseUsdc.toFixed(2)} USDC on chain but the Supply panel shows Available: ${available}`,
    );
    return `Supply form shows Available: ${available}`;
  });
  await t.step("Enter an amount", "type 100; the form previews a position 100 higher and enables Review", async () => {
    await panel.getByRole("textbox", { name: "Supply USDC" }).fill("100");
    await panel.getByRole("button", { name: "Review" }).waitFor();
    return await checkPositionPreview(panel, t.balances.sparkUsdc, 100);
  });
  await t.shot("supply-form");
  await reviewWithoutSigning(t, panel, { verb: "Supply", amount: 100 });
}

async function vaultWithdraw(t) {
  const { page } = t;
  const panel = page.getByRole("tabpanel", { name: "Withdraw" });
  await t.step(
    "Open the Withdraw tab",
    "with a supply position the tab is enabled and shows the withdrawable amount",
    async () => {
      await openSparkConnected(t);
      const tab = page.getByRole("tab", { name: "Withdraw" });
      await page
        .waitForFunction(() => {
          const el = [...document.querySelectorAll('[role="tab"]')].find((e) => e.textContent === "Withdraw");
          return el && !el.hasAttribute("disabled");
        })
        .catch(() => {
          throw new Error(
            `Withdraw stayed disabled although ${short(t.watch.address)} holds ${t.balances.sparkUsdc.toFixed(2)} USDC in Spark on chain`,
          );
        });
      await tab.click();
      const text = await waitForText(panel, /Available: [\d.,]+[KMB]?/);
      const available = parseAmount(/Available: ([\d.,]+[KMB]?)/.exec(text)[1]);
      expect(
        near(available, t.balances.sparkUsdc),
        `${short(t.watch.address)} holds ${t.balances.sparkUsdc.toFixed(2)} USDC in Spark on chain but the Withdraw panel shows Available: ${available}`,
      );
      return `Withdraw form shows Available: ${available}`;
    },
  );
  await t.step("Enter an amount", "type 50; the form previews a position 50 lower and enables Review", async () => {
    await panel.getByRole("textbox", { name: "Withdraw USDC" }).fill("50");
    await panel.getByRole("button", { name: "Review" }).waitFor();
    return await checkPositionPreview(panel, t.balances.sparkUsdc, -50);
  });
  await t.shot("withdraw-form");
  await reviewWithoutSigning(t, panel, { verb: "Withdraw", amount: 50 });
}

// Supply, part and all of a position on a vault V2, each up to the Review dialog. Building the transactions reads
// every adapter the vault holds, so an adapter the SDK doesn't know fails here while the page still renders.
const vaultV2Actions = (vault) => async (t) => {
  const { page } = t;
  const supply = page.getByRole("tabpanel", { name: "Supply" });
  const withdraw = page.getByRole("tabpanel", { name: "Withdraw" });
  await t.step("Connect on the vault page", `open ${vault.name} and connect one of its depositors`, async () => {
    await page.goto(`${t.baseUrl}/earn/${vault.chainId}/${vault.address}`);
    await page.getByRole("heading", { level: 1, name: vault.name }).waitFor();
    await connectWatchWallet(t);
    await waitForText(supply, /Available: [\d.,]+[KMB]?/);
    return `${short(t.watch.address)} holds ${t.watch.usdc.toFixed(2)} USDC and ${t.watch.held.toFixed(2)} USDC in the vault`;
  });
  await t.step(
    "Enter a supply amount",
    `type ${V2_AMOUNT}; the form previews a position that much higher`,
    async () => {
      await supply.getByRole("textbox", { name: "Supply USDC" }).fill(String(V2_AMOUNT));
      await supply.getByRole("button", { name: "Review" }).waitFor();
      return checkPositionPreview(supply, t.watch.held, V2_AMOUNT);
    },
  );
  await reviewWithoutSigning(t, supply, { verb: "Supply", amount: V2_AMOUNT, label: "supply" });
  await t.step(
    "Enter a withdraw amount",
    `on the Withdraw tab, type ${V2_AMOUNT}; the position goes down by it`,
    async () => {
      await page.getByRole("tab", { name: "Withdraw" }).click();
      await withdraw.getByRole("textbox", { name: "Withdraw USDC" }).fill(String(V2_AMOUNT));
      await withdraw.getByRole("button", { name: "Review" }).waitFor();
      return checkPositionPreview(withdraw, t.watch.held, -V2_AMOUNT);
    },
  );
  await reviewWithoutSigning(t, withdraw, { verb: "Withdraw", amount: V2_AMOUNT, label: "partial withdraw" });
  await t.step("Choose Max", "Max fills in the whole position", async () => {
    await withdraw.getByRole("button", { name: "Max" }).click();
    await withdraw.getByRole("button", { name: "Review" }).waitFor();
    // The drop is the position as Core REST has it, which can trail the chain by a few cents of interest.
    return checkPositionPreview(withdraw, t.watch.held, -t.watch.held, 0.05);
  });
  await reviewWithoutSigning(t, withdraw, { verb: "Withdraw", label: "max withdraw", held: t.watch.held });
};

async function borrowMarkets(t) {
  const { page } = t;
  const rows = page.locator('main article a[href^="/borrow/"]');
  let links = [];
  await t.step(
    "Open Borrow from the header",
    "the Borrow nav link shows the market table; Total borrowed is what Core REST has for its markets",
    async () => {
      await refreshCached(t, "/borrow");
      await page.goto(`${t.baseUrl}/earn`);
      await page.getByRole("banner").getByRole("link", { name: "Borrow" }).click();
      await page.waitForURL("**/borrow");
      await page.getByRole("heading", { level: 1, name: "Borrow" }).waitFor();
      await rows.first().waitFor();
      const borrowed = usd(await waitForText(page.getByRole("button", { name: /^Total borrowed/ }), NONZERO_USD));
      links = await allRowLinks(page, rows);
      const expected = expectListed(
        await expectedMarketLinks(t.api, links),
        links,
        "markets the configured vaults can hold",
      );
      const loanTokens = new Map();
      const core_rest_total = await checkTotal("Total borrowed", borrowed, links, (chainId, id) =>
        marketBorrowsUsd(t.api, { chainId, id }, loanTokens),
      );
      return { rows: links.length, expected, total_borrowed: borrowed, core_rest_total };
    },
  );
  await t.shot("borrow-list");
  await t.step("Filter by chain", "choose Base in All Chains; exactly the Base markets remain", async () => {
    await page.getByRole("button", { name: "All Chains" }).click();
    await page.getByRole("option", { name: /^Base/ }).click();
    await page.keyboard.press("Escape");
    await page.waitForURL(/chains=Base/);
    let hrefs = [];
    for (const deadline = Date.now() + STEP_TIMEOUT; Date.now() < deadline; await page.waitForTimeout(250)) {
      hrefs = await rows.evaluateAll((links) => links.map((a) => a.getAttribute("href")));
      if (hrefs.length > 0 && hrefs.every((href) => href.startsWith("/borrow/8453/"))) break;
    }
    const offChain = hrefs.filter((href) => !href.startsWith("/borrow/8453/"));
    expect(
      hrefs.length > 0 && offChain.length === 0,
      `rows from other chains: ${offChain.slice(0, 3).join(", ") || "none listed"}`,
    );
    const shown = await allRowLinks(page, rows);
    expectSameRows(
      shown,
      links.filter((href) => href.startsWith("/borrow/8453/")),
    );
    return `${shown.length} rows shown (of ${links.length} before), all /borrow/8453/`;
  });
  await t.shot("borrow-filtered-base");
}

async function marketPage(t) {
  const { page } = t;
  await t.step("Open a market from Borrow", "click the first market row; its page opens", async () => {
    await page.goto(`${t.baseUrl}/borrow`);
    const row = page.locator('main article a[href^="/borrow/"]').first();
    await row.waitFor();
    await row.click();
    await page.waitForURL(/\/borrow\/\d+\/0x[0-9a-f]{64}$/);
    return page.url().replace(t.baseUrl, "");
  });
  await t.step(
    "Read the market",
    "key metrics and LLTV match Core REST; rate model and vault allocation render",
    async () => {
      const [chainId, id] = page.url().split("/").slice(-2);
      const market = `/v0/blue/markets/${chainId}:${id}`;
      await openFresh(t, `/borrow/${chainId}/${id}`);
      const [root, state, averages] = await Promise.all(
        ["", "/state", "/apy-averages"].map((route) => coreRest(t.api, `${market}${route}`)),
      );
      const [token, price] = await Promise.all([
        coreRest(t.api, `/v0/tokens/${chainId}:${root.loan_token}`),
        tokenPrice(t.api, chainId, root.loan_token),
      ]);
      const toUsd = (raw) => (Number(raw ?? 0) / 10 ** token.decimals) * price;
      const metric = async (name) => usd(await waitForText(page.getByRole("button", { name }).first(), /\$\d/));
      const supply = await metric(/^Total Supply/);
      expect(
        near(parseAmount(supply), toUsd(state.total_supply_assets)),
        `Total Supply ${supply} is not Core REST's ${formatUsd(toUsd(state.total_supply_assets))}`,
      );
      const available = await checkAvailableToBorrow(
        t,
        { chainId, id, loanToken: root.loan_token, decimals: token.decimals },
        DEPOSITS_TOLERANCE * toUsd(state.total_supply_assets),
      );
      const rate = await checkRate(
        page.getByRole("button", { name: /^Net Rate \(1d\)/ }).first(),
        averages.borrow_apy_averages["24h"],
      );
      await page.getByText("Interest Rate Model").first().waitFor();
      const lltv = /LLTV ([\d.]+)%/.exec(
        await waitForText(page.getByRole("button", { name: /^LLTV/ }), /LLTV [\d.]+%/),
      )[1];
      expect(
        Math.abs(Number(lltv) - Number(root.lltv_wad) / 1e16) <= 0.01,
        `LLTV ${lltv}% is not Core REST's ${Number(root.lltv_wad) / 1e16}%`,
      );
      await page.getByText("Vault Allocation").waitFor();
      return { total_supply: supply, available_to_borrow: available, net_rate_1d: rate, lltv: `${lltv}%` };
    },
  );
  await t.step("See the borrow form", "the Borrow action card offers collateral and borrow inputs", async () => {
    const panel = page.getByRole("tabpanel", { name: "Borrow" });
    await panel.waitFor();
    const inputs = await panel.getByRole("textbox").count();
    expect(inputs >= 2, `expected collateral and borrow inputs, saw ${inputs}`);
    return flat(await panel.innerText()).slice(0, 160);
  });
  await t.shot("market-page");
}

// Below 1080px the action card becomes two buttons, each opening a drawer: its title and its input labels
// must be those of the action chosen.
async function checkDrawers(t, forms) {
  const { page } = t;
  for (const [action, labels] of Object.entries(forms)) {
    const expected = labels.join(", ");
    await t.step(
      `Open the ${action} drawer`,
      `${action} opens a drawer titled ${action} with ${expected}`,
      async () => {
        await page.getByRole("main").getByRole("button", { name: action, exact: true }).click();
        const drawer = page.getByRole("dialog");
        const title = flat(await drawer.getByRole("heading").first().innerText());
        expect(title === action, `the ${action} drawer is titled "${title}"`);
        const inputs = drawer.getByRole("textbox");
        await present(inputs, `input in the ${action} drawer`);
        const shown = (await inputs.evaluateAll((all) => all.map((input) => input.labels?.[0]?.textContent))).join(
          ", ",
        );
        expect(shown === expected, `the ${action} drawer asks for "${shown}", not "${expected}"`);
        return `titled ${title}, asks for ${shown}`;
      },
    );
    await t.shot(`${action.toLowerCase()}-drawer`);
    await t.step(`Close the ${action} drawer`, "Close hides the drawer", async () => {
      await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    });
  }
  await t.step("Leave without signing", "no signing request reached the wallet", async () => {
    const signing = await t.signingAttempts();
    expect(signing.length === 0, `the wallet was asked to sign: ${signing.join(", ")}`);
    return `wallet requests: ${[...new Set((await t.walletLog()).map((entry) => entry.method))].join(", ")}`;
  });
}

async function vaultDrawers(t) {
  await t.step("Connect on a phone", "at 390x844, Spark USDC on Base connects the watch wallet", async () => {
    await t.page.setViewportSize({ width: 390, height: 844 });
    await openSparkConnected(t);
    await t.page.getByRole("dialog").waitFor({ state: "hidden" });
    return `connected as ${short(t.watch.address)}`;
  });
  await checkDrawers(t, { Supply: ["Supply USDC"], Withdraw: ["Withdraw USDC"] });
}

// Repay is enabled only for a wallet with a position in the market, so the watch wallet here is one of the
// market's borrowers.
async function marketDrawers(t) {
  const { page } = t;
  let market;
  let borrower;
  let forms;
  await t.step("Pick a market and a borrower", "a market listed on /borrow has a borrower on Core REST", async () => {
    await page.goto(`${t.baseUrl}/borrow`);
    const rows = page.locator('main article a[href^="/borrow/"]');
    await rows.first().waitFor();
    const links = await rows.evaluateAll((anchors) => anchors.map((a) => a.getAttribute("href")));
    for (market of links) {
      const [chainId, id] = market.split("/").slice(-2);
      const positions = await coreRest(t.api, `/v0/blue/markets/${chainId}:${id}/borrow-positions?limit=1`);
      borrower = positions[0]?.borrower_address;
      if (!borrower) continue;
      const root = await coreRest(t.api, `/v0/blue/markets/${chainId}:${id}`);
      const [collateral, loan] = await Promise.all(
        [root.collateral_token, root.loan_token].map((token) => coreRest(t.api, `/v0/tokens/${chainId}:${token}`)),
      );
      forms = {
        Borrow: [`Add ${collateral.symbol}`, `Borrow ${loan.symbol}`],
        Repay: [`Repay ${loan.symbol}`, `Withdraw ${collateral.symbol}`],
      };
      return `${borrower} borrows on ${market}`;
    }
    throw new JourneyInconclusive(`no borrower on Core REST in the ${links.length} markets on the first page`);
  });
  await t.step("Connect on a phone", "at 390x844, the market page connects the borrower", async () => {
    const config = {
      address: borrower,
      chainId: Number(market.split("/")[2]),
      chainIds: CHAIN_IDS,
      name: WALLET_NAME,
    };
    await page.addInitScript(`window.__VERIFY_WALLET_CONFIG__ = ${JSON.stringify(config)};`);
    await page.addInitScript({ path: path.join(SCRIPTS, "watch-wallet.js") });
    await page.setViewportSize({ width: 390, height: 844 });
    await openFresh(t, market);
    await connectWatchWallet({ ...t, watch: { address: borrower } });
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    return `connected as ${short(borrower)}`;
  });
  await checkDrawers(t, forms);
}

async function legalPages(t) {
  const { page } = t;
  for (const [link, heading, url] of [
    ["Terms", "Terms of Use", "/terms"],
    ["Privacy", "Privacy Policy", "/privacy"],
  ]) {
    await t.step(`Open ${link} from the footer`, `${url} shows ${heading}`, async () => {
      await page.goto(`${t.baseUrl}/earn`);
      await page.getByRole("contentinfo").getByRole("link", { name: link }).click();
      await page.waitForURL(`**${url}`);
      await page.getByRole("heading", { level: 1, name: heading }).waitFor();
      return flat(await page.locator("main").innerText()).slice(0, 120);
    });
    await t.shot(url.slice(1));
  }
}

async function themeToggle(t) {
  const { page } = t;
  const theme = () => page.evaluate(() => (document.documentElement.classList.contains("dark") ? "dark" : "light"));
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await t.step(
    "Toggle the theme",
    "the footer toggle flips the page and its background between light and dark",
    async () => {
      await page.goto(`${t.baseUrl}/earn`);
      await page.getByRole("heading", { level: 1, name: "Earn" }).waitFor();
      const first = await theme();
      const firstBackground = await background();
      await page.getByRole("contentinfo").getByRole("button").last().click();
      await page.waitForFunction(
        (was) => (document.documentElement.classList.contains("dark") ? "dark" : "light") !== was,
        first,
      );
      await page
        .waitForFunction((was) => getComputedStyle(document.body).backgroundColor !== was, firstBackground, {
          timeout: 5_000,
        })
        .catch(() => {
          throw new Error(`the theme class changed but the page background stayed ${firstBackground}`);
        });
      return `${first} (${firstBackground}) -> ${await theme()} (${await background()})`;
    },
  );
  await t.shot("theme-toggled");
  await t.step("Reload", "the chosen theme persists across a reload", async () => {
    const chosen = await theme();
    await page.reload();
    await page.getByRole("heading", { level: 1, name: "Earn" }).waitFor();
    const after = await theme();
    expect(after === chosen, `theme reset to ${after}`);
    return `still ${after}`;
  });
}

async function notFound(t) {
  const { page } = t;
  await t.step("Open an unknown path", "a 404 page explains and offers Return Home", async () => {
    const response = await page.goto(`${t.baseUrl}/this-page-does-not-exist`);
    expect(response.status() === 404, `status ${response.status()}`);
    await page.getByRole("heading", { level: 1, name: "Page not found" }).waitFor();
    return "HTTP 404, Page not found";
  });
  await t.shot("not-found");
  await t.step(
    "Open bad market URLs",
    "an unknown market and malformed market URLs each answer 404 with Page not found",
    async () => {
      // A new id on every run: Next caches rendered pages by URL, so a fixed one could answer from an older render.
      const id = `0x${randomBytes(32).toString("hex")}`;
      const urls = {
        "unknown market": `/borrow/1/${id}`,
        "market id too short": `/borrow/1/${id.slice(0, 20)}`,
        "market id too long": `/borrow/1/${id}ab`,
        "unsupported chain": `/borrow/999999/${id}`,
        "chain not a number": `/borrow/abc/${id}`,
      };
      const wrong = [];
      for (const [label, url] of Object.entries(urls)) {
        const status = (await page.goto(`${t.baseUrl}${url}`)).status();
        const title = page.getByRole("heading", { level: 1 }).first();
        const heading = flat(await title.innerText({ timeout: 10_000 }).catch(() => "no heading"));
        if (status !== 404 || heading !== "Page not found") wrong.push(`${label}: ${status} "${heading}"`);
      }
      expect(wrong.length === 0, wrong.join("; "));
      return `HTTP 404, Page not found for: ${Object.keys(urls).join(", ")}`;
    },
  );
  await t.shot("bad-market-url");
  await t.step("Return Home", "the button lands on /earn", async () => {
    await page.getByRole("link", { name: "Return Home" }).click();
    await page.waitForURL("**/earn");
    await page.getByRole("heading", { level: 1, name: "Earn" }).waitFor();
    return "/earn";
  });
}

async function apiRoutes(t) {
  const { page } = t;
  const results = [];
  const call = async (name, method, route, { body, headers = {}, expectStatus, check }) => {
    await t.step(name, `${method} ${route.replace(t.watch.address, "<watch>")} answers ${expectStatus}`, async () => {
      const response = await page.request.fetch(`${t.baseUrl}${route}`, {
        method,
        headers,
        data: body === undefined ? undefined : JSON.stringify(body),
        failOnStatusCode: false,
      });
      const text = await response.text();
      results.push({ method, route, status: response.status(), body: text.slice(0, 140) });
      expect(response.status() === expectStatus, `status ${response.status()}: ${text.slice(0, 160)}`);
      const detail = check ? await check(text) : null;
      return `${response.status()} ${detail ?? text.slice(0, 100)}`;
    });
  };
  const json = { "content-type": "application/json" };
  const origin = { ...json, origin: t.baseUrl };
  const account = `/api/account/${t.watch.address}`;
  await call("RPC proxy read", "POST", "/api/rpc/8453", {
    headers: origin,
    body: { jsonrpc: "2.0", id: 1, method: "eth_chainId" },
    expectStatus: 200,
    check: (text) => {
      expect(JSON.parse(text).result === "0x2105", "eth_chainId is not Base");
      return "eth_chainId = 0x2105";
    },
  });
  await call("RPC proxy refuses broadcasting", "POST", "/api/rpc/8453", {
    headers: origin,
    body: { jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: ["0x00"] },
    expectStatus: 404,
  });
  await call("RPC proxy needs an Origin", "POST", "/api/rpc/8453", {
    headers: json,
    body: { jsonrpc: "2.0", id: 1, method: "eth_chainId" },
    expectStatus: 401,
  });
  await call("RPC proxy rejects unknown chains", "POST", "/api/rpc/5", {
    headers: origin,
    body: { jsonrpc: "2.0", id: 1, method: "eth_chainId" },
    expectStatus: 400,
  });
  await call("Vault positions", "GET", `${account}/vault-positions`, {
    expectStatus: 200,
    check: (text) => {
      const positions = Object.values(JSON.parse(text)["8453"] ?? {});
      expect(
        positions.some((p) => BigInt(p?.assets?.raw ?? 0) > 0n),
        "no Base vault position for the watch address",
      );
      return "a Base vault position with assets > 0";
    },
  });
  await call("Market positions", "GET", `${account}/market-positions`, {
    expectStatus: 200,
    check: (text) => {
      const chains = Object.keys(JSON.parse(text));
      const missing = CHAIN_IDS.filter((id) => !chains.includes(String(id)));
      expect(missing.length === 0, `no markets for chains ${missing.join(", ")}`);
      return `chains ${chains.join(",")}`;
    },
  });
  await call("Rewards", "GET", `${account}/rewards`, {
    expectStatus: 200,
    check: (text) => `chains ${Object.keys(JSON.parse(text)).join(",")}`,
  });
  // The withdraw form sets no limit when this route fails, so only this step notices.
  for (const [name, vault, state] of [
    ["Withdrawable assets (V1)", STEAKHOUSE_USDC, `${VAULT}/state`],
    [
      "Withdrawable assets (V2)",
      STEAKHOUSE_HIGH_YIELD_V2,
      `/v1/vaults-v2/${STEAKHOUSE_HIGH_YIELD_V2.chainId}:${STEAKHOUSE_HIGH_YIELD_V2.address}/state`,
    ],
  ]) {
    const route = `/api/vault/${vault.chainId}/${vault.address}/withdrawable-assets`;
    await call(name, "GET", route, {
      expectStatus: 200,
      check: async (text) => {
        let { withdrawableAssets } = JSON.parse(text);
        let { withdrawable_assets } = await coreRest(t.api, state);
        const first = withdrawableAssets;
        // A large withdrawal or borrow between the two reads moves it, so read both once more.
        const moved = !near(Number(withdrawableAssets), Number(withdrawable_assets));
        if (moved) {
          ({ withdrawableAssets } = await (await page.request.get(`${t.baseUrl}${route}`)).json());
          ({ withdrawable_assets } = await coreRest(t.api, state));
        }
        expect(
          near(Number(withdrawableAssets), Number(withdrawable_assets)),
          `${withdrawableAssets} is not Core REST's withdrawable_assets (${withdrawable_assets}), on two reads`,
        );
        return `${withdrawableAssets}, Core REST ${withdrawable_assets}${moved ? ` (${first} on the first read)` : ""}`;
      },
    });
  }
  const ofacLogFrom = serverLogSize(t.logFile);
  await call("OFAC screening", "GET", `${account}/is-ofac-sanctioned`, {
    expectStatus: 200,
    check: (text) => {
      // The screen fails closed: when the sanctions oracle read fails, the route answers true without
      // screening, so that answer says nothing about the build and the step must never pass on it.
      const failedClosed = serverLogSince(t.logFile, ofacLogFrom)
        .split("\n")
        .some((line) => line.includes(`Unable to screen ${t.watch.address}`) && line.includes("failing closed"));
      if (failedClosed) {
        throw new JourneyInconclusive(
          "OFAC screening could not read the sanctions oracle through MAINNET_RPC_URL_1 and failed closed (server log), so it screened nothing; rerun with a working mainnet RPC",
        );
      }
      expect(text.trim() === "false", `expected false, got ${text}`);
      return "false";
    },
  });
  await call("Invalid address", "GET", "/api/account/zzz/rewards", { expectStatus: 400 });
  await call("Country", "GET", "/api/country", {
    headers: { "x-vercel-ip-country": t.country },
    expectStatus: 200,
    check: (text) => {
      expect(JSON.parse(text) === t.country, `got ${text}`);
      return text;
    },
  });
  await call("CSP report", "POST", "/api/csp-report", {
    headers: json,
    body: {
      "csp-report": {
        "document-uri": `${t.baseUrl}/earn`,
        "violated-directive": "img-src",
        "blocked-uri": "https://example.invalid/x.png",
      },
    },
    expectStatus: 200,
  });
  await call("robots.txt", "GET", "/robots.txt", {
    expectStatus: 200,
    check: (text) => {
      expect(/Disallow: \/api\//.test(text), "no Disallow: /api/");
      return "Disallow: /api/";
    },
  });
  await call("sitemap.xml", "GET", "/sitemap.xml", {
    expectStatus: 200,
    check: (text) => {
      expect(/<urlset/.test(text) && /\/earn</.test(text), "no /earn entry");
      return "urlset with /earn";
    },
  });
  await call("Web manifest", "GET", "/manifest.webmanifest", {
    expectStatus: 200,
    check: (text) => {
      const { name } = JSON.parse(text);
      expect(name === "Morpho Blueprint", `the manifest name is ${name}`);
      return name;
    },
  });
  const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const rowsHtml = results
    .map(
      (r) =>
        `<tr><td>${r.method}</td><td>${escapeHtml(r.route.replace(t.watch.address, "<watch>"))}</td><td>${r.status}</td><td><code>${escapeHtml(r.body)}</code></td></tr>`,
    )
    .join("");
  await page.setContent(
    `<html><body style="font:13px system-ui;padding:16px"><h1>api-routes against ${t.baseUrl}</h1><table border="1" cellpadding="4" style="border-collapse:collapse"><tr><th>method</th><th>route</th><th>status</th><th>body (first 140 characters)</th></tr>${rowsHtml}</table></body></html>`,
  );
  await t.shot("api-results");
}

export const JOURNEYS = {
  "earn-vault-list": { run: earnVaultList },
  "vault-page": { run: vaultPage },
  "vault-v2-page": { run: vaultV2Page },
  "wallet-connect": { run: walletConnect, wallet: true, needs: NEEDS.walletConnect },
  "vault-deposit": { run: vaultDeposit, wallet: true, needs: NEEDS.deposit },
  "vault-withdraw": { run: vaultWithdraw, wallet: true, needs: NEEDS.withdraw },
  "vault-drawers": { run: vaultDrawers, wallet: true, needs: NEEDS.walletConnect },
  "vault-v2-actions-ethereum": {
    run: vaultV2Actions(STEAKHOUSE_HIGH_YIELD_V2),
    wallet: true,
    holderOf: STEAKHOUSE_HIGH_YIELD_V2,
  },
  "vault-v2-actions-base": { run: vaultV2Actions(GAUNTLET_FRONTIER_V2), wallet: true, holderOf: GAUNTLET_FRONTIER_V2 },
  "borrow-markets": { run: borrowMarkets },
  "market-page": { run: marketPage },
  "market-drawers": { run: marketDrawers },
  "legal-pages": { run: legalPages },
  "theme-toggle": { run: themeToggle },
  "not-found": { run: notFound },
  "api-routes": { run: apiRoutes, needs: NEEDS.apiRoutes },
};

// ---------- runner ----------

export async function runJourneys({
  chromium,
  baseUrl,
  logFile,
  outDir,
  ids,
  report,
  watchAddress,
  country,
  api,
  onProgress,
}) {
  const needs = ids.map((id) => JOURNEYS[id]?.needs).filter(Boolean);
  let watch = null;
  let watchError = null;
  if (needs.length) {
    try {
      watch = await resolveWatchAddress(baseUrl, watchAddress, api, unionNeeds(needs));
      report.watchWallet = watch;
    } catch (error) {
      watchError = error;
      report.watchWallet = { error: String(error.message ?? error), checked: error.checked };
    }
  }
  const browser = await chromium.launch();
  const origin = new URL(baseUrl).origin;
  try {
    for (const id of ids) {
      const journey = JOURNEYS[id];
      const feature = {
        id,
        status: "pass",
        reason: null,
        startedAt: new Date().toISOString(),
        durationMs: 0,
        steps: [],
        screenshots: [],
        pageErrors: [],
        serverErrors: [],
        rateLimited: [],
        consoleErrors: [],
        thirdPartyFailures: [],
        ignored: [],
        walletRequests: [],
      };
      report.features.push(feature);
      const started = Date.now();
      mkdirSync(path.join(outDir, id), { recursive: true });
      if (!journey) {
        Object.assign(feature, { status: "fail", reason: "no journey for this feature-map entry" });
        continue;
      }
      if (journey.needs && !watch) {
        Object.assign(
          feature,
          watchError instanceof JourneyInconclusive
            ? { status: "inconclusive", reason: `inconclusive: ${watchError.message}` }
            : { status: "fail", reason: `no watch address: ${watchError.message ?? watchError}` },
        );
        continue;
      }
      let journeyWatch = watch;
      if (journey.holderOf) {
        try {
          journeyWatch = await resolveV2Holder(baseUrl, api, journey.holderOf);
          feature.watchWallet = journeyWatch;
        } catch (error) {
          const inconclusive = error instanceof JourneyInconclusive;
          Object.assign(feature, {
            status: inconclusive ? "inconclusive" : "fail",
            reason: `${inconclusive ? "inconclusive" : "no watch address"}: ${error.message}`,
          });
          continue;
        }
      }
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
      // Vercel's edge adds the visitor's country to each request it forwards; a local server gets
      // none, so same-origin requests carry it here as they do in production.
      await context.route(
        (url) => url.origin === origin,
        (route) => {
          const url = route.request().url();
          if (VERCEL_ONLY.some((pattern) => pattern.test(url))) {
            feature.ignored.push({ url: url.replace(origin, ""), why: "served only on Vercel" });
            return route.fulfill({ status: 204, body: "" });
          }
          return route.continue({ headers: { ...route.request().headers(), "x-vercel-ip-country": country } });
        },
      );
      if (journey.wallet) {
        const config = {
          address: journeyWatch.address,
          chainId: journeyWatch.chainId ?? SPARK_USDC_BASE.chainId,
          chainIds: CHAIN_IDS,
          name: WALLET_NAME,
        };
        await context.addInitScript(`window.__VERIFY_WALLET_CONFIG__ = ${JSON.stringify(config)};`);
        await context.addInitScript({ path: path.join(SCRIPTS, "watch-wallet.js") });
      }
      const page = await context.newPage();
      page.setDefaultTimeout(STEP_TIMEOUT);
      page.setDefaultNavigationTimeout(STEP_TIMEOUT);
      page.on("pageerror", (error) => feature.pageErrors.push(error.message.slice(0, 500)));
      page.on("console", (message) => {
        if (message.type() === "error") feature.consoleErrors.push(message.text().slice(0, 300));
      });
      page.on("response", (response) => {
        const url = response.url();
        if (url.startsWith(origin) && response.status() >= 500) {
          feature.serverErrors.push({ url: url.replace(origin, ""), status: response.status() });
        } else if (url.startsWith(origin) && response.status() === 429) {
          feature.rateLimited.push({ url: url.replace(origin, ""), status: 429 });
        } else if (!url.startsWith(origin) && response.status() >= 400) {
          feature.thirdPartyFailures.push({ url: url.split("?")[0], status: response.status() });
        }
      });
      const walletLog = async () => (await page.evaluate(() => window.__verifyWalletLog ?? []).catch(() => [])) ?? [];
      let shotIndex = 0;
      const t = {
        page,
        baseUrl,
        logFile,
        country,
        watch: journeyWatch,
        api,
        async step(action, expectation, fn) {
          const step = { action, expect: expectation, ok: false, detail: null, ms: 0 };
          feature.steps.push(step);
          const t0 = Date.now();
          try {
            step.detail = (await fn()) ?? null;
            step.ok = true;
          } catch (error) {
            step.detail = String(error.message ?? error)
              .split("\n")[0]
              .slice(0, 400);
            if (error instanceof JourneyInconclusive) {
              step.inconclusive = true;
              throw error;
            }
            throw new Error(`${action}: ${step.detail}`);
          } finally {
            step.ms = Date.now() - t0;
          }
        },
        async shot(name) {
          const file = path.join(id, `${String(++shotIndex).padStart(2, "0")}-${name}.png`);
          await page.waitForTimeout(500);
          await page.screenshot({ path: path.join(outDir, file) });
          feature.screenshots.push(file);
        },
        walletLog,
        async signingAttempts() {
          return (await walletLog()).filter((entry) => entry.blocked).map((entry) => entry.method);
        },
      };
      try {
        if (journey.needs) {
          await t.step(
            "Check the watch address on chain",
            `before connecting, the watch address is ${describeNeeds(journey.needs)} (read through /api/rpc/8453)`,
            () => checkWatchBalances(t, journey.needs),
          );
        }
        await journey.run(t);
      } catch (error) {
        if (error instanceof JourneyInconclusive) {
          feature.status = "inconclusive";
          feature.reason = `inconclusive: ${String(error.message).slice(0, 500)}`;
          feature.durationMs = Date.now() - started;
          await context.close();
          onProgress?.();
          continue;
        }
        feature.status = "fail";
        feature.reason = String(error.message ?? error)
          .split("\n")[0]
          .slice(0, 500);
        const boundary = await page
          .getByRole("heading", { name: "Oops! Something went wrong." })
          .count()
          .catch(() => 0);
        if (boundary) feature.reason += " (the app error boundary rendered)";
        const file = path.join(id, "failure.png");
        await page.screenshot({ path: path.join(outDir, file) }).catch(() => {});
        feature.screenshots.push(file);
      }
      if (journey.wallet) {
        feature.walletRequests = await walletLog();
        const blocked = feature.walletRequests.filter((entry) => entry.blocked);
        if (blocked.length && feature.status === "pass") {
          Object.assign(feature, {
            status: "fail",
            reason: `the journey requested signing: ${blocked.map((e) => e.method).join(", ")}`,
          });
        }
      }
      const errorBoundary = await page
        .getByRole("heading", { name: "Oops! Something went wrong." })
        .count()
        .catch(() => 0);
      if (feature.status === "pass" && errorBoundary)
        Object.assign(feature, { status: "fail", reason: "the app error boundary rendered" });
      if (feature.status === "pass" && feature.pageErrors.length) {
        Object.assign(feature, { status: "fail", reason: `uncaught page error: ${feature.pageErrors[0]}` });
      }
      if (feature.status === "pass" && feature.serverErrors.length) {
        const first = feature.serverErrors[0];
        Object.assign(feature, { status: "fail", reason: `server error: ${first.status} on ${first.url}` });
      }
      feature.durationMs = Date.now() - started;
      await context.close();
      onProgress?.();
    }
  } finally {
    await browser.close();
  }
}
