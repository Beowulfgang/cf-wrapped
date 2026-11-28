// Reads a Cloudflare account with a read-only API token and returns raw numbers.
// The token lives only in this function's arguments: it is never logged or stored.

const API = "https://api.cloudflare.com/client/v4";
const DAY = 86_400;
const MAX_ZONES = 50;
const MAX_ACCOUNTS = 2;
const ZONES_PER_QUERY = 10; // GraphQL limit for zone-scoped queries
const MAX_CALLS = 46; // Workers free plan allows 50 subrequests per request

export interface RawDay {
  date: string;
  requests: number;
  bytes: number;
  cachedRequests: number;
  cachedBytes: number;
  threats: number;
  pageViews: number;
  uniques: number;
  encryptedRequests: number;
}
export interface RawZoneHttp {
  days: RawDay[];
  countries: { code: string; requests: number; threats: number }[];
  statuses: { status: number; requests: number }[];
  browsers: { name: string; pageViews: number }[];
  /** Cloudflare's classification of the visitor IP: searchEngine, badHost, monitoringService, noRecord... */
  ipClasses: { type: string; requests: number }[];
  contentTypes: { type: string; requests: number }[];
}
export interface RawZone {
  id: string;
  name: string;
  plan: string;
  /** active, pending (nameservers never switched), moved... */
  status: string;
  createdOn: string;
  accountId: string;
}
export interface RawWorker {
  name: string;
  requests: number;
  errors: number;
  subrequests: number;
  cpuP50: number;
}
export interface RawAccount {
  id: string;
  name: string;
  scripts: { name: string; createdOn: string; modifiedOn: string }[] | null;
  workers: RawWorker[] | null;
  workersFrom: string | null;
  kv: number | null;
  d1: number | null;
  r2: number | null;
  pages: number | null;
  /** Domains registered through Cloudflare Registrar. */
  domains: { name: string; createdAt: string; expiresAt: string; autoRenew: boolean }[] | null;
  /** Counts for other products, keyed by EXTRAS below. null means not readable or not looked up. */
  extras: Record<string, number | null>;
}

/** Other products worth a mention: one cheap list call each, and only a count is kept. */
export const EXTRAS: { key: string; path: string; count: (result: any, total: number | null) => number }[] = [
  { key: "tunnels", path: "/cfd_tunnel?is_deleted=false&per_page=50", count: listCount },
  { key: "accessApps", path: "/access/apps?per_page=50", count: listCount },
  { key: "turnstile", path: "/challenges/widgets?per_page=50", count: listCount },
  { key: "queues", path: "/queues?per_page=50", count: listCount },
  { key: "durableObjects", path: "/workers/durable_objects/namespaces?per_page=50", count: listCount },
  { key: "streamVideos", path: "/stream/storage-usage", count: (r) => num(r?.videoCount) },
  { key: "images", path: "/images/v1/stats", count: (r) => num(r?.count?.current) },
  { key: "aiGateways", path: "/ai-gateway/gateways?per_page=50", count: listCount },
];
function listCount(result: any, total: number | null): number {
  return Math.max(total ?? 0, Array.isArray(result) ? result.length : 0);
}
export interface Raw {
  now: string;
  year: number;
  zones: RawZone[];
  zoneTotal: number;
  http: Record<string, RawZoneHttp>;
  httpFrom: string | null;
  httpTo: string | null;
  /** Zones whose traffic was read completely. Only these can honestly be called idle. */
  httpOk: string[];
  /** True when the window starts after Jan 1 only because Cloudflare's retention for the plan ends there. */
  httpLimitedByPlan: boolean;
  accounts: RawAccount[];
  notes: string[];
}

export class TokenError extends Error {}

type Fetcher = typeof fetch;

export async function collect(
  token: string,
  now = new Date(),
  fetcher: Fetcher = fetch,
  /** Dev-only hook for API error messages. Never receives the token. */
  debug: (message: string) => void = () => {},
): Promise<Raw> {
  let calls = 0;
  let capped = false;
  const noteSet = new Set<string>();
  const notes = { push: (n: string) => void noteSet.add(n) };
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  async function rest(path: string): Promise<{ ok: boolean; status: number; result: any; total: number | null }> {
    if (++calls > MAX_CALLS) {
      capped = true;
      return { ok: false, status: 0, result: null, total: null };
    }
    try {
      const res = await fetcher(`${API}${path}`, { headers });
      const body: any = await res.json().catch(() => null);
      if (!res.ok || !body?.success) debug(`REST ${path.replace(/[0-9a-f]{32}/g, ":id")} -> ${res.status} ${JSON.stringify(body?.errors ?? null)}`);
      return {
        ok: res.ok && !!body?.success,
        status: res.status,
        result: body?.result ?? null,
        total: body?.result_info?.total_count ?? null,
      };
    } catch {
      return { ok: false, status: 0, result: null, total: null };
    }
  }

  async function gql(query: string): Promise<any | null> {
    if (++calls > MAX_CALLS) {
      capped = true;
      return null;
    }
    try {
      const res = await fetcher(`${API}/graphql`, { method: "POST", headers, body: JSON.stringify({ query }) });
      const body: any = await res.json().catch(() => null);
      if (!res.ok || !body?.data || body.errors?.length) {
        debug(`GraphQL ${query.slice(0, 90).replace(/[0-9a-f]{32}/g, ":id")}... -> ${res.status} ${JSON.stringify(body?.errors ?? null).slice(0, 600)}`);
        return null;
      }
      return body.data;
    } catch {
      return null;
    }
  }

  // Wrapped covers the current year; in early January it still shows last year.
  const year = now.getUTCMonth() === 0 && now.getUTCDate() < 15 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1) / 1000;
  const nowSec = Math.floor(now.getTime() / 1000);
  const endSec = Math.min(nowSec, Date.UTC(year + 1, 0, 1) / 1000 - 1);

  const [zonesRes, accountsRes] = await Promise.all([
    rest(`/zones?per_page=${MAX_ZONES}&order=name`),
    rest(`/accounts?per_page=20`),
  ]);
  if (!zonesRes.ok && !accountsRes.ok) {
    if (zonesRes.status === 400 || zonesRes.status === 401 || zonesRes.status === 403) {
      throw new TokenError("Cloudflare rejected that token. Check that you copied the whole thing and that it has the read permissions listed above.");
    }
    throw new Error("Could not reach the Cloudflare API. Try again in a minute.");
  }

  const zones: RawZone[] = ((zonesRes.result as any[]) ?? [])
    .filter((z) => /^[0-9a-f]{32}$/.test(z?.id ?? ""))
    .map((z) => ({
      id: z.id,
      name: String(z.name ?? ""),
      plan: String(z.plan?.name ?? ""),
      status: String(z.status ?? ""),
      createdOn: String(z.created_on ?? ""),
      accountId: String(z.account?.id ?? ""),
    }));
  const zoneTotal = zonesRes.total ?? zones.length;
  if (zoneTotal > zones.length) notes.push(`Only the first ${zones.length} of ${zoneTotal} zones were counted.`);

  const accountMap = new Map<string, string>();
  for (const a of (accountsRes.result as any[]) ?? []) {
    if (/^[0-9a-f]{32}$/.test(a?.id ?? "")) accountMap.set(a.id, String(a.name ?? ""));
  }
  for (const z of (zonesRes.result as any[]) ?? []) {
    const id = z?.account?.id;
    if (/^[0-9a-f]{32}$/.test(id ?? "") && !accountMap.has(id)) accountMap.set(id, String(z.account?.name ?? ""));
  }
  const accountIds = [...accountMap.keys()].slice(0, MAX_ACCOUNTS);
  if (accountMap.size > MAX_ACCOUNTS) notes.push(`Only ${MAX_ACCOUNTS} of ${accountMap.size} accounts were counted.`);

  // With several accounts and many zones there isn't room for every product on every account.
  const extrasEverywhere = accountIds.length === 1 || zones.length <= 10;
  if (!extrasEverywhere) notes.push("Some smaller products were only counted for the first account.");
  const [httpOut, accounts] = await Promise.all([
    collectHttp(),
    Promise.all(accountIds.map((id, i) => collectAccount(id, accountMap.get(id) ?? "", extrasEverywhere || i === 0))),
  ]);

  if (capped) notes.push("This account is big enough that some numbers were skipped to stay inside API limits, so totals may be low.");
  return {
    now: now.toISOString(),
    year,
    zones,
    zoneTotal,
    http: httpOut.http,
    httpFrom: httpOut.from,
    httpTo: httpOut.to,
    httpOk: httpOut.ok,
    httpLimitedByPlan: httpOut.limitedByPlan,
    accounts,
    notes: [...noteSet],
  };

  // ---- zone HTTP analytics -------------------------------------------------

  async function collectHttp(): Promise<{ http: Record<string, RawZoneHttp>; from: string | null; to: string | null; ok: string[]; limitedByPlan: boolean }> {
    const http: Record<string, RawZoneHttp> = {};
    if (!zones.length) return { http, from: null, to: null, ok: [], limitedByPlan: false };

    // How far back each zone's daily data goes depends on its plan, so ask.
    const limits = new Map<string, { notOlderThan: number; maxDuration: number }>();
    const disabled = new Set<string>();
    const batches = chunk(zones.map((z) => z.id), ZONES_PER_QUERY);
    await Promise.all(
      batches.map(async (ids) => {
        const data = await gql(
          `{viewer{zones(filter:{zoneTag_in:${JSON.stringify(ids)}}){zoneTag settings{httpRequests1dGroups{enabled maxDuration notOlderThan}}}}}`,
        );
        for (const z of data?.viewer?.zones ?? []) {
          const s = z?.settings?.httpRequests1dGroups;
          if (s?.enabled === false) disabled.add(z.zoneTag);
          else if (s?.notOlderThan > 0) limits.set(z.zoneTag, { notOlderThan: s.notOlderThan, maxDuration: s.maxDuration || s.notOlderThan });
        }
      }),
    );

    // Group zones that share a window so each query stays inside every zone's limits.
    const groups = new Map<string, { from: number; maxDuration: number; ids: string[]; byPlan: boolean }>();
    let expired = false;
    for (const z of zones) {
      if (disabled.has(z.id)) continue;
      const lim = limits.get(z.id) ?? { notOlderThan: 365 * DAY, maxDuration: 365 * DAY };
      const oldest = nowSec - lim.notOlderThan + DAY;
      const from = Math.max(yearStart, oldest);
      if (from > endSec) {
        expired = true; // early January, and last year's data has already aged out
        continue;
      }
      const key = `${dateOf(from)}|${lim.maxDuration}`;
      if (!groups.has(key)) groups.set(key, { from, maxDuration: lim.maxDuration, ids: [], byPlan: limits.has(z.id) && oldest > yearStart });
      groups.get(key)!.ids.push(z.id);
    }
    if (expired) notes.push(`Cloudflare no longer keeps ${year} traffic history for some of these sites.`);

    let earliest: number | null = null;
    let earliestByPlan = false;
    let incomplete = false;
    const seen = new Set<string>();
    const failed = new Set<string>();
    const jobs: Promise<void>[] = [];
    for (const g of groups.values()) {
      let windows = splitWindow(g.from, endSec, g.maxDuration);
      let byPlan = g.byPlan;
      if (windows.length > 4) {
        windows = windows.slice(-4);
        byPlan = false;
        notes.push("Some older traffic was skipped to stay inside API limits.");
      }
      for (const ids of chunk(g.ids, ZONES_PER_QUERY)) {
        for (const [start, b] of windows) {
          jobs.push(
            (async () => {
              let a = start;
              let fellBack = false;
              let ok = await httpQuery(ids, a, b);
              if (!ok && windows.length === 1 && b - a > 30 * DAY) {
                // The settings lookup can fail or overstate; fall back to the last 30 days.
                a = b - 29 * DAY;
                fellBack = true;
                ok = await httpQuery(ids, a, b);
              }
              if (!ok || fellBack) incomplete = true;
              if (!ok) return void ids.forEach((id) => failed.add(id));
              ids.forEach((id) => seen.add(id));
              if (earliest === null || a < earliest) {
                earliest = a;
                earliestByPlan = byPlan && !fellBack;
              }
            })(),
          );
        }
      }
    }
    await Promise.all(jobs);
    if (earliest === null) {
      if (!expired) notes.push("Traffic analytics could not be read with this token.");
      return { http, from: null, to: null, ok: [], limitedByPlan: false };
    }
    if (incomplete) notes.push("Some traffic history could not be read, so totals may be low.");
    return {
      http,
      from: dateOf(earliest),
      to: dateOf(endSec),
      ok: [...seen].filter((id) => !failed.has(id)),
      limitedByPlan: earliestByPlan,
    };

    async function httpQuery(ids: string[], a: number, b: number): Promise<boolean> {
      const f = `filter:{date_geq:"${dateOf(a)}",date_leq:"${dateOf(b)}"}`;
      const data = await gql(
        `{viewer{zones(filter:{zoneTag_in:${JSON.stringify(ids)}}){zoneTag ` +
          `daily:httpRequests1dGroups(limit:400,orderBy:[date_ASC],${f}){dimensions{date} sum{requests bytes cachedRequests cachedBytes threats pageViews encryptedRequests} uniq{uniques}} ` +
          `maps:httpRequests1dGroups(limit:1,${f}){sum{countryMap{clientCountryName requests threats} responseStatusMap{edgeResponseStatus requests} browserMap{uaBrowserFamily pageViews} ipClassMap{ipType requests} contentTypeMap{edgeResponseContentTypeName requests}}}` +
          `}}}`,
      );
      if (!data) return false;
      for (const z of data.viewer?.zones ?? []) {
        const out = (http[z.zoneTag] ??= { days: [], countries: [], statuses: [], browsers: [], ipClasses: [], contentTypes: [] });
        for (const d of z.daily ?? []) {
          out.days.push({
            date: d.dimensions.date,
            requests: num(d.sum?.requests),
            bytes: num(d.sum?.bytes),
            cachedRequests: num(d.sum?.cachedRequests),
            cachedBytes: num(d.sum?.cachedBytes),
            threats: num(d.sum?.threats),
            pageViews: num(d.sum?.pageViews),
            uniques: num(d.uniq?.uniques),
            encryptedRequests: num(d.sum?.encryptedRequests),
          });
        }
        const m = z.maps?.[0]?.sum;
        for (const c of m?.countryMap ?? []) out.countries.push({ code: String(c.clientCountryName), requests: num(c.requests), threats: num(c.threats) });
        for (const s of m?.responseStatusMap ?? []) out.statuses.push({ status: num(s.edgeResponseStatus), requests: num(s.requests) });
        for (const c of m?.ipClassMap ?? []) out.ipClasses.push({ type: String(c.ipType), requests: num(c.requests) });
        for (const c of m?.contentTypeMap ?? []) out.contentTypes.push({ type: String(c.edgeResponseContentTypeName), requests: num(c.requests) });
        for (const br of m?.browserMap ?? []) out.browsers.push({ name: String(br.uaBrowserFamily), pageViews: num(br.pageViews) });
      }
      return true;
    }
  }

  // ---- per-account: Workers and storage ------------------------------------

  async function collectAccount(id: string, name: string, withExtras: boolean): Promise<RawAccount> {
    const base = `/accounts/${id}`;
    const extrasJob = Promise.all(
      EXTRAS.map(async (e) => {
        if (!withExtras) return [e.key, null] as const;
        const r = await rest(`${base}${e.path}`);
        return [e.key, r.ok ? e.count(r.result, r.total) : null] as const;
      }),
    );
    const [scriptsRes, kv, d1, r2, pages, registrar, workers] = await Promise.all([
      rest(`${base}/workers/scripts`),
      rest(`${base}/storage/kv/namespaces?per_page=100`),
      rest(`${base}/d1/database?per_page=100`),
      rest(`${base}/r2/buckets?per_page=1000`),
      rest(`${base}/pages/projects`),
      rest(`${base}/registrar/registrations?per_page=100`),
      collectWorkers(id),
    ]);
    const count = (r: { ok: boolean; result: any; total: number | null }, pick?: (x: any) => any[]) => {
      if (!r.ok) return null;
      const list = pick ? pick(r.result) : r.result;
      return Math.max(r.total ?? 0, Array.isArray(list) ? list.length : 0);
    };
    return {
      id,
      name,
      scripts: scriptsRes.ok && Array.isArray(scriptsRes.result)
        ? scriptsRes.result.map((s: any) => ({ name: String(s.id ?? ""), createdOn: String(s.created_on ?? ""), modifiedOn: String(s.modified_on ?? "") }))
        : null,
      workers: workers.list,
      workersFrom: workers.from,
      kv: count(kv),
      d1: count(d1),
      r2: count(r2, (x) => x?.buckets),
      pages: count(pages),
      domains: registrar.ok && Array.isArray(registrar.result)
        ? registrar.result.map((d: any) => ({
            name: String(d.domain_name ?? ""),
            createdAt: String(d.created_at ?? ""),
            expiresAt: String(d.expires_at ?? ""),
            autoRenew: d.auto_renew === true,
          }))
        : null,
      extras: Object.fromEntries(await extrasJob),
    };
  }

  async function collectWorkers(id: string): Promise<{ list: RawWorker[] | null; from: string | null }> {
    const s = (await gql(`{viewer{accounts(filter:{accountTag:"${id}"}){settings{workersInvocationsAdaptive{enabled maxDuration notOlderThan}}}}}`))
      ?.viewer?.accounts?.[0]?.settings?.workersInvocationsAdaptive;
    const notOlderThan = s?.notOlderThan > 0 ? s.notOlderThan : 90 * DAY;
    const maxDuration = s?.maxDuration > 0 ? s.maxDuration : 30 * DAY;
    const from = Math.max(yearStart, nowSec - notOlderThan + DAY);
    // Datetime filters are exact, so these windows are contiguous: [a, b) with the last one closed.
    const step = Math.max(DAY, maxDuration - DAY);
    const all: [number, number][] = [];
    for (let a = from; a <= endSec; a += step) all.push([a, Math.min(endSec + 1, a + step)]);
    const windows = all.slice(-4);
    const merged = new Map<string, RawWorker & { cpuWeight: number }>();
    let earliest: number | null = null;
    await Promise.all(
      windows.map(async ([a, b]) => {
        const data = await gql(
          `{viewer{accounts(filter:{accountTag:"${id}"}){workersInvocationsAdaptive(limit:1000,filter:{datetime_geq:"${isoOf(a)}",datetime_lt:"${isoOf(b)}"}){dimensions{scriptName} sum{requests errors subrequests} quantiles{cpuTimeP50}}}}}`,
        );
        if (!data) return;
        earliest = earliest === null ? a : Math.min(earliest, a);
        for (const row of data.viewer?.accounts?.[0]?.workersInvocationsAdaptive ?? []) {
          const name = String(row.dimensions?.scriptName ?? "");
          if (!name) continue;
          const w = merged.get(name) ?? { name, requests: 0, errors: 0, subrequests: 0, cpuP50: 0, cpuWeight: 0 };
          const r = num(row.sum?.requests);
          w.requests += r;
          w.errors += num(row.sum?.errors);
          w.subrequests += num(row.sum?.subrequests);
          // Medians can't be merged exactly; a request-weighted mean of them is close enough for a fun stat.
          w.cpuWeight += num(row.quantiles?.cpuTimeP50) * r;
          merged.set(name, w);
        }
      }),
    );
    if (earliest === null) return { list: null, from: null };
    const list = [...merged.values()].map(({ cpuWeight, ...w }) => ({ ...w, cpuP50: w.requests ? cpuWeight / w.requests : 0 }));
    return { list, from: dateOf(earliest) };
  }
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
function dateOf(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}
function isoOf(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 19) + "Z";
}
/** Split [from, to] into consecutive windows no longer than maxDuration (kept a day short for safety). */
export function splitWindow(from: number, to: number, maxDuration: number): [number, number][] {
  const step = Math.max(DAY, maxDuration - DAY);
  const out: [number, number][] = [];
  for (let a = from; a <= to; a += step + DAY) out.push([a, Math.min(to, a + step)]);
  return out;
}
