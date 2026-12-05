var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/build.ts
var TONES = ["roast", "vibes", "plain"];
function build(raw, opts) {
  const yearPrefix = `${raw.year}-`;
  const perDay = /* @__PURE__ */ new Map();
  const totals = { requests: 0, bytes: 0, cachedRequests: 0, cachedBytes: 0, threats: 0, pageViews: 0 };
  const countries = /* @__PURE__ */ new Map();
  const browsers = /* @__PURE__ */ new Map();
  const status = { ok: 0, redirect: 0, clientError: 0, serverError: 0, notFound: 0 };
  let encryptedRequests = 0;
  let crawlerRequests = 0;
  let shadyRequests = 0;
  const contentTypes = /* @__PURE__ */ new Map();
  const shady = /* @__PURE__ */ new Set(["badHost", "scan", "securityScanner", "tor", "greylist"]);
  const zoneTotals = [];
  raw.zones.forEach((zone) => {
    const h = raw.http[zone.id];
    let requests = 0;
    let bytes = 0;
    for (const d of h?.days ?? []) {
      requests += d.requests;
      bytes += d.bytes;
      totals.requests += d.requests;
      totals.bytes += d.bytes;
      totals.cachedRequests += d.cachedRequests;
      totals.cachedBytes += d.cachedBytes;
      totals.threats += d.threats;
      totals.pageViews += d.pageViews;
      encryptedRequests += d.encryptedRequests;
      const day = perDay.get(d.date) ?? { requests: 0, uniques: 0 };
      day.requests += d.requests;
      day.uniques += d.uniques;
      perDay.set(d.date, day);
    }
    for (const c of h?.countries ?? []) {
      if (c.requests > 0 && /^[A-Z]{2}$/.test(c.code) && c.code !== "XX" && c.code !== "T1") {
        countries.set(c.code, (countries.get(c.code) ?? 0) + c.requests);
      }
    }
    for (const b of h?.browsers ?? []) {
      if (b.pageViews > 0 && b.name && !/unknown/i.test(b.name)) browsers.set(b.name, (browsers.get(b.name) ?? 0) + b.pageViews);
    }
    for (const c of h?.ipClasses ?? []) {
      if (c.type === "searchEngine") crawlerRequests += c.requests;
      else if (shady.has(c.type)) shadyRequests += c.requests;
    }
    for (const c of h?.contentTypes ?? []) {
      if (c.requests > 0 && c.type && !/^(unknown|empty)$/i.test(c.type)) contentTypes.set(c.type, (contentTypes.get(c.type) ?? 0) + c.requests);
    }
    for (const s of h?.statuses ?? []) {
      if (s.status >= 200 && s.status < 300) status.ok += s.requests;
      else if (s.status >= 300 && s.status < 400) status.redirect += s.requests;
      else if (s.status >= 400 && s.status < 500) status.clientError += s.requests;
      else if (s.status >= 500) status.serverError += s.requests;
      if (s.status === 404) status.notFound += s.requests;
    }
    zoneTotals.push({ id: zone.id, name: zone.name, requests, bytes });
  });
  let http = null;
  if (raw.httpFrom && raw.httpTo && totals.requests > 0) {
    const daily = [];
    const weekday = [0, 0, 0, 0, 0, 0, 0];
    const weekdayDays = [0, 0, 0, 0, 0, 0, 0];
    let busiest = null;
    let peakVisitors = 0;
    const end = Date.parse(raw.httpTo);
    for (let t = Date.parse(raw.httpFrom); t <= end; t += 864e5) {
      const date = new Date(t).toISOString().slice(0, 10);
      const day = perDay.get(date);
      const r = day?.requests ?? 0;
      daily.push(r);
      weekday[new Date(t).getUTCDay()] += r;
      weekdayDays[new Date(t).getUTCDay()]++;
      if (r > 0 && (!busiest || r > busiest.requests)) busiest = { date, requests: r };
      peakVisitors = Math.max(peakVisitors, day?.uniques ?? 0);
    }
    const average = totals.requests / daily.length;
    http = {
      from: raw.httpFrom,
      to: raw.httpTo,
      days: daily.length,
      ...totals,
      peakVisitors,
      limitedByPlan: raw.httpLimitedByPlan,
      daily,
      weekday: weekday.map((v, i) => weekdayDays[i] ? Math.round(v / weekdayDays[i]) : 0),
      busiest: busiest ? { ...busiest, timesAverage: round1(busiest.requests / average) } : null,
      countries: top(countries, 6).map(([code, requests]) => ({ code, requests })),
      countryCount: countries.size,
      status,
      browsers: top(browsers, 4).map(([name, pageViews]) => ({ name, pageViews })),
      encryptedRequests,
      crawlerRequests,
      shadyRequests,
      topContentType: top(contentTypes, 1).map(([type, requests]) => ({ type: type.slice(0, 20), requests }))[0] ?? null
    };
  }
  let scriptCount = null;
  let newScripts = null;
  const workerRows = [];
  let workersFrom = null;
  let sawWorkerAnalytics = false;
  const lazy = /^(test[-_]?\d*|tmp|temp|foo|bar|asdf|untitled|worker|my-worker|new-worker|hello-?world([-_]?\d+)?|delete-?me.*|do-not-.*|.+-(final|copy|plz|old|tmp|test)|.+-final-.+)$/i;
  const lazyFound = [];
  const inventory = { kv: null, d1: null, r2: null, pages: null };
  const add = /* @__PURE__ */ __name((key, n) => {
    if (n !== null && n !== void 0) inventory[key] = (inventory[key] ?? 0) + n;
  }, "add");
  const registered = [];
  let sawRegistrar = false;
  for (const a of raw.accounts) {
    if (a.scripts) {
      scriptCount = (scriptCount ?? 0) + a.scripts.length;
      newScripts = (newScripts ?? 0) + a.scripts.filter((s) => s.createdOn.startsWith(yearPrefix)).length;
      lazyFound.push(...a.scripts.map((s) => s.name).filter((n) => lazy.test(n)));
    }
    if (a.workers) {
      sawWorkerAnalytics = true;
      workerRows.push(...a.workers);
      if (a.workersFrom && (!workersFrom || a.workersFrom < workersFrom)) workersFrom = a.workersFrom;
    }
    for (const k of ["kv", "d1", "r2", "pages"]) add(k, a[k]);
    for (const [k, n] of Object.entries(a.extras)) add(k, n);
    if (a.domains) {
      sawRegistrar = true;
      registered.push(...a.domains);
    }
  }
  workerRows.sort((x, y) => y.requests - x.requests);
  const wReq = sum(workerRows.map((w) => w.requests));
  const workers = scriptCount || wReq > 0 ? {
    count: scriptCount,
    newThisYear: newScripts,
    from: sawWorkerAnalytics ? workersFrom : null,
    requests: wReq,
    errors: sum(workerRows.map((w) => w.errors)),
    subrequests: sum(workerRows.map((w) => w.subrequests)),
    cpuP50: wReq ? sum(workerRows.map((w) => w.cpuP50 * w.requests)) / wReq : 0,
    top: workerRows.filter((w) => w.requests > 0).slice(0, 5).map((w, i) => ({ name: opts.hideNames ? `Worker ${i + 1}` : w.name, requests: w.requests })),
    lazyNames: lazyFound.length,
    lazyExample: opts.hideNames ? null : lazyFound[0] ?? null
  } : null;
  let domains = null;
  if (sawRegistrar && registered.length) {
    const zoneAdded = new Map(raw.zones.map((z) => [z.name, Date.parse(z.createdOn)]));
    const years = registered.map((d) => Number(d.createdAt.slice(0, 4))).filter((y) => y > 1990);
    const upcoming = registered.map((d) => d.expiresAt.slice(0, 10)).filter((d) => d > raw.now.slice(0, 10)).sort();
    domains = {
      count: registered.length,
      boughtThisYear: registered.filter((d) => d.createdAt.startsWith(yearPrefix)).length,
      transferredIn: registered.filter((d) => {
        const added = zoneAdded.get(d.name);
        return added !== void 0 && Date.parse(d.createdAt) < added - 2 * 864e5;
      }).length,
      oldestYear: years.length ? Math.min(...years) : null,
      autoRenewOff: registered.filter((d) => !d.autoRenew).length,
      nextExpiry: upcoming[0] ?? null,
      tlds: new Set(registered.map((d) => d.name.split(".").slice(1).join("."))).size
    };
  }
  const okZones = new Set(raw.httpOk);
  const zonesOut = {
    count: raw.zoneTotal,
    newThisYear: raw.zones.filter((z) => z.createdOn.startsWith(yearPrefix)).length,
    pending: raw.zones.filter((z) => z.status === "pending").length,
    paid: raw.zones.filter((z) => z.plan && !/free/i.test(z.plan)).length,
    idle: http ? zoneTotals.filter((z) => z.requests === 0 && okZones.has(z.id)).length : 0,
    top: zoneTotals.filter((z) => z.requests > 0).sort((x, y) => y.requests - x.requests).slice(0, 5).map((z, i) => ({ name: opts.hideNames ? `Site ${i + 1}` : z.name, requests: z.requests, bytes: z.bytes }))
  };
  return {
    v: 1,
    year: raw.year,
    createdAt: raw.now,
    name: opts.name,
    hideNames: opts.hideNames,
    http,
    zones: zonesOut,
    workers,
    domains,
    inventory,
    tone: opts.tone ?? "roast",
    persona: pickPersona(http, zonesOut, workers, inventory, domains),
    notes: raw.notes
  };
}
__name(build, "build");
function pickPersona(http, zones, workers, inv, domains) {
  const cacheRate = http && http.requests ? http.cachedRequests / http.requests : 0;
  const storage = (inv.kv ?? 0) + (inv.d1 ?? 0) + (inv.r2 ?? 0);
  const scripts = workers?.count ?? 0;
  const p = /* @__PURE__ */ __name((key, title, roast, vibes, plain) => ({ key, title, blurbs: { roast, vibes, plain } }), "p");
  const candidates = [
    [
      http && http.requests > 5e3 && workers && workers.requests > http.requests * 0.5 ? 4 : scripts >= 8 ? 3 : 0,
      p(
        "worker-bee",
        "The Worker Bee",
        "You saw a problem and wrote a function. Then another. At this point the functions are calling each other and nobody is in charge.",
        "You see a problem and you ship a function for it. Small, sharp tools, running everywhere at once. That is real craft.",
        "Most of what you run is Workers code at the edge."
      )
    ],
    [
      cacheRate >= 0.6 && http.requests > 5e3 ? 3.5 : 0,
      p(
        "cache-whisperer",
        "The Cache Whisperer",
        "Your best performance trick is making sure your own code runs as little as possible. Honestly, wise.",
        "Most of your visitors got an instant answer from the edge. Fast for them, gentle on your servers. Beautifully done.",
        "Most of your requests are served from cache."
      )
    ],
    [
      zones.idle >= 3 ? 3.6 : zones.count >= 10 || (domains?.count ?? 0) >= 10 ? 3.2 : zones.count >= 6 ? 2 : 0,
      p(
        "domain-collector",
        "The Domain Collector",
        "Other people have hobbies. You have renewal fees. Every idea got a domain and most of them got nothing else.",
        "Every idea you have gets a home. Some are still waiting for their moment, and that is what optimism looks like.",
        "You manage a large number of domains."
      )
    ],
    [
      http && http.threats > 1e3 && http.threats / http.requests > 0.01 ? 3.4 : 0,
      p(
        "bouncer",
        "The Bouncer",
        "A suspicious share of your audience is people trying to break in. You are popular, just not in the way you hoped.",
        "Plenty of bad traffic came knocking and none of it got in. Your visitors were safe all year because of choices you made.",
        "A notable share of your traffic was blocked as threats."
      )
    ],
    [
      http && http.countryCount >= 100 ? 3 : 0,
      p(
        "globetrotter",
        "The Globetrotter",
        "Traffic from over a hundred countries. Most of it was bots on a world tour, but it still counts on a map.",
        "People in over a hundred countries saw something you made this year. That is a genuinely global audience.",
        "Your traffic came from more than 100 countries."
      )
    ],
    [
      storage >= 8 ? 2.5 : 0,
      p(
        "data-hoarder",
        "The Data Hoarder",
        "Buckets, databases, key-value stores. You have somewhere to put everything and no idea what is in any of it.",
        "Buckets, databases, key-value stores: you built real systems with real state. That is the hard part, and you did it.",
        "You use a lot of storage products: KV, D1 and R2."
      )
    ],
    [
      zones.newThisYear + (workers?.newThisYear ?? 0) >= 6 ? 2.8 : 0,
      p(
        "serial-shipper",
        "The Serial Shipper",
        "You started something new roughly every time you got bored. Finishing one remains, technically, an option.",
        "You kept starting new things all year. Most people never start one. Keep going.",
        "You launched many new sites and Workers this year."
      )
    ],
    [
      http && http.requests >= 1e6 ? 2.2 : 0,
      p(
        "crowd-pleaser",
        "The Crowd Pleaser",
        "Seven figures of requests. Somebody actually uses this stuff, and frankly we are as surprised as you are.",
        "Over a million requests. People rely on what you built, every minute of every day.",
        "Your sites served more than a million requests."
      )
    ],
    [
      (inv.tunnels ?? 0) >= 2 ? 3.3 : 0,
      p(
        "homelabber",
        "The Homelabber",
        "There is a computer in a closet somewhere doing the work of a $5 server, and you tunnelled it to the internet on purpose. Your power bill knows.",
        "You run your own hardware and connect it to the world yourself. Curious, capable, and fully in control of your stack.",
        "You run several Cloudflare Tunnels to your own infrastructure."
      )
    ],
    [
      (inv.accessApps ?? 0) >= 3 ? 3.1 : 0,
      p(
        "gatekeeper",
        "The Gatekeeper",
        "Everything you run sits behind a login screen. Either you are very secure or nobody else was ever going to visit anyway.",
        "You put a proper front door on everything you run. Careful, deliberate, and looking out for the people who depend on you.",
        "You protect several applications with Cloudflare Access."
      )
    ],
    [
      http && http.requests > 5e3 && http.crawlerRequests / http.requests > 0.3 ? 3.45 : 0,
      p(
        "bot-whisperer",
        "The Bot Whisperer",
        "Your most loyal audience is search engine crawlers. They read everything you publish. They have never once clicked subscribe.",
        "Search engines cannot stop reading your work. You made something easy to find, and that is how audiences begin.",
        "A large share of your traffic comes from search engine crawlers."
      )
    ],
    [
      1,
      p(
        "tinkerer",
        "The Quiet Tinkerer",
        "A global network spanning hundreds of cities, on standby, for this. It is fine. We were not busy.",
        "Small, steady, and entirely yours. Not everything has to be web scale to be worth making.",
        "A small, steady setup."
      )
    ]
  ];
  candidates.sort((a, b) => b[0] - a[0]);
  return candidates[0][1];
}
__name(pickPersona, "pickPersona");
function top(map, n) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}
__name(top, "top");
function sum(values) {
  return values.reduce((a, b) => a + b, 0);
}
__name(sum, "sum");
function round1(n) {
  return Math.round(n * 10) / 10;
}
__name(round1, "round1");

// src/collect.ts
var API = "https://api.cloudflare.com/client/v4";
var DAY = 86400;
var MAX_ZONES = 50;
var MAX_ACCOUNTS = 2;
var ZONES_PER_QUERY = 10;
var MAX_CALLS = 46;
var EXTRAS = [
  { key: "tunnels", path: "/cfd_tunnel?is_deleted=false&per_page=50", count: listCount },
  { key: "accessApps", path: "/access/apps?per_page=50", count: listCount },
  { key: "turnstile", path: "/challenges/widgets?per_page=50", count: listCount },
  { key: "queues", path: "/queues?per_page=50", count: listCount },
  { key: "durableObjects", path: "/workers/durable_objects/namespaces?per_page=50", count: listCount },
  { key: "streamVideos", path: "/stream/storage-usage", count: /* @__PURE__ */ __name((r) => num(r?.videoCount), "count") },
  { key: "images", path: "/images/v1/stats", count: /* @__PURE__ */ __name((r) => num(r?.count?.current), "count") },
  { key: "aiGateways", path: "/ai-gateway/gateways?per_page=50", count: listCount }
];
function listCount(result, total) {
  return Math.max(total ?? 0, Array.isArray(result) ? result.length : 0);
}
__name(listCount, "listCount");
var TokenError = class extends Error {
  static {
    __name(this, "TokenError");
  }
};
async function collect(token, now = /* @__PURE__ */ new Date(), fetcher = fetch, debug = () => {
}) {
  let calls = 0;
  let capped = false;
  const noteSet = /* @__PURE__ */ new Set();
  const notes = { push: /* @__PURE__ */ __name((n) => void noteSet.add(n), "push") };
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  async function rest(path) {
    if (++calls > MAX_CALLS) {
      capped = true;
      return { ok: false, status: 0, result: null, total: null };
    }
    try {
      const res = await fetcher(`${API}${path}`, { headers });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) debug(`REST ${path.replace(/[0-9a-f]{32}/g, ":id")} -> ${res.status} ${JSON.stringify(body?.errors ?? null)}`);
      return {
        ok: res.ok && !!body?.success,
        status: res.status,
        result: body?.result ?? null,
        total: body?.result_info?.total_count ?? null
      };
    } catch {
      return { ok: false, status: 0, result: null, total: null };
    }
  }
  __name(rest, "rest");
  async function gql(query) {
    if (++calls > MAX_CALLS) {
      capped = true;
      return null;
    }
    try {
      const res = await fetcher(`${API}/graphql`, { method: "POST", headers, body: JSON.stringify({ query }) });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.data || body.errors?.length) {
        debug(`GraphQL ${query.slice(0, 90).replace(/[0-9a-f]{32}/g, ":id")}... -> ${res.status} ${JSON.stringify(body?.errors ?? null).slice(0, 600)}`);
        return null;
      }
      return body.data;
    } catch {
      return null;
    }
  }
  __name(gql, "gql");
  const year = now.getUTCMonth() === 0 && now.getUTCDate() < 15 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1) / 1e3;
  const nowSec = Math.floor(now.getTime() / 1e3);
  const endSec = Math.min(nowSec, Date.UTC(year + 1, 0, 1) / 1e3 - 1);
  const [zonesRes, accountsRes] = await Promise.all([
    rest(`/zones?per_page=${MAX_ZONES}&order=name`),
    rest(`/accounts?per_page=20`)
  ]);
  if (!zonesRes.ok && !accountsRes.ok) {
    if (zonesRes.status === 400 || zonesRes.status === 401 || zonesRes.status === 403) {
      throw new TokenError("Cloudflare rejected that token. Check that you copied the whole thing and that it has the read permissions listed above.");
    }
    throw new Error("Could not reach the Cloudflare API. Try again in a minute.");
  }
  const zones = (zonesRes.result ?? []).filter((z) => /^[0-9a-f]{32}$/.test(z?.id ?? "")).map((z) => ({
    id: z.id,
    name: String(z.name ?? ""),
    plan: String(z.plan?.name ?? ""),
    status: String(z.status ?? ""),
    createdOn: String(z.created_on ?? ""),
    accountId: String(z.account?.id ?? "")
  }));
  const zoneTotal = zonesRes.total ?? zones.length;
  if (zoneTotal > zones.length) notes.push(`Only the first ${zones.length} of ${zoneTotal} zones were counted.`);
  const accountMap = /* @__PURE__ */ new Map();
  for (const a of accountsRes.result ?? []) {
    if (/^[0-9a-f]{32}$/.test(a?.id ?? "")) accountMap.set(a.id, String(a.name ?? ""));
  }
  for (const z of zonesRes.result ?? []) {
    const id = z?.account?.id;
    if (/^[0-9a-f]{32}$/.test(id ?? "") && !accountMap.has(id)) accountMap.set(id, String(z.account?.name ?? ""));
  }
  const accountIds = [...accountMap.keys()].slice(0, MAX_ACCOUNTS);
  if (accountMap.size > MAX_ACCOUNTS) notes.push(`Only ${MAX_ACCOUNTS} of ${accountMap.size} accounts were counted.`);
  const extrasEverywhere = accountIds.length === 1 || zones.length <= 10;
  if (!extrasEverywhere) notes.push("Some smaller products were only counted for the first account.");
  const [httpOut, accounts] = await Promise.all([
    collectHttp(),
    Promise.all(accountIds.map((id, i) => collectAccount(id, accountMap.get(id) ?? "", extrasEverywhere || i === 0)))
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
    notes: [...noteSet]
  };
  async function collectHttp() {
    const http = {};
    if (!zones.length) return { http, from: null, to: null, ok: [], limitedByPlan: false };
    const limits = /* @__PURE__ */ new Map();
    const disabled = /* @__PURE__ */ new Set();
    const batches = chunk(zones.map((z) => z.id), ZONES_PER_QUERY);
    await Promise.all(
      batches.map(async (ids) => {
        const data = await gql(
          `{viewer{zones(filter:{zoneTag_in:${JSON.stringify(ids)}}){zoneTag settings{httpRequests1dGroups{enabled maxDuration notOlderThan}}}}}`
        );
        for (const z of data?.viewer?.zones ?? []) {
          const s = z?.settings?.httpRequests1dGroups;
          if (s?.enabled === false) disabled.add(z.zoneTag);
          else if (s?.notOlderThan > 0) limits.set(z.zoneTag, { notOlderThan: s.notOlderThan, maxDuration: s.maxDuration || s.notOlderThan });
        }
      })
    );
    const groups = /* @__PURE__ */ new Map();
    let expired = false;
    for (const z of zones) {
      if (disabled.has(z.id)) continue;
      const lim = limits.get(z.id) ?? { notOlderThan: 365 * DAY, maxDuration: 365 * DAY };
      const oldest = nowSec - lim.notOlderThan + DAY;
      const from = Math.max(yearStart, oldest);
      if (from > endSec) {
        expired = true;
        continue;
      }
      const key = `${dateOf(from)}|${lim.maxDuration}`;
      if (!groups.has(key)) groups.set(key, { from, maxDuration: lim.maxDuration, ids: [], byPlan: limits.has(z.id) && oldest > yearStart });
      groups.get(key).ids.push(z.id);
    }
    if (expired) notes.push(`Cloudflare no longer keeps ${year} traffic history for some of these sites.`);
    let earliest = null;
    let earliestByPlan = false;
    let incomplete = false;
    const seen = /* @__PURE__ */ new Set();
    const failed = /* @__PURE__ */ new Set();
    const jobs = [];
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
            })()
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
      limitedByPlan: earliestByPlan
    };
    async function httpQuery(ids, a, b) {
      const f = `filter:{date_geq:"${dateOf(a)}",date_leq:"${dateOf(b)}"}`;
      const data = await gql(
        `{viewer{zones(filter:{zoneTag_in:${JSON.stringify(ids)}}){zoneTag daily:httpRequests1dGroups(limit:400,orderBy:[date_ASC],${f}){dimensions{date} sum{requests bytes cachedRequests cachedBytes threats pageViews encryptedRequests} uniq{uniques}} maps:httpRequests1dGroups(limit:1,${f}){sum{countryMap{clientCountryName requests threats} responseStatusMap{edgeResponseStatus requests} browserMap{uaBrowserFamily pageViews} ipClassMap{ipType requests} contentTypeMap{edgeResponseContentTypeName requests}}}}}}`
      );
      if (!data) return false;
      for (const z of data.viewer?.zones ?? []) {
        const out = http[z.zoneTag] ??= { days: [], countries: [], statuses: [], browsers: [], ipClasses: [], contentTypes: [] };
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
            encryptedRequests: num(d.sum?.encryptedRequests)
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
    __name(httpQuery, "httpQuery");
  }
  __name(collectHttp, "collectHttp");
  async function collectAccount(id, name, withExtras) {
    const base = `/accounts/${id}`;
    const extrasJob = Promise.all(
      EXTRAS.map(async (e) => {
        if (!withExtras) return [e.key, null];
        const r = await rest(`${base}${e.path}`);
        return [e.key, r.ok ? e.count(r.result, r.total) : null];
      })
    );
    const [scriptsRes, kv, d1, r2, pages, registrar, workers] = await Promise.all([
      rest(`${base}/workers/scripts`),
      rest(`${base}/storage/kv/namespaces?per_page=100`),
      rest(`${base}/d1/database?per_page=100`),
      rest(`${base}/r2/buckets?per_page=1000`),
      rest(`${base}/pages/projects`),
      rest(`${base}/registrar/registrations?per_page=100`),
      collectWorkers(id)
    ]);
    const count2 = /* @__PURE__ */ __name((r, pick) => {
      if (!r.ok) return null;
      const list = pick ? pick(r.result) : r.result;
      return Math.max(r.total ?? 0, Array.isArray(list) ? list.length : 0);
    }, "count");
    return {
      id,
      name,
      scripts: scriptsRes.ok && Array.isArray(scriptsRes.result) ? scriptsRes.result.map((s) => ({ name: String(s.id ?? ""), createdOn: String(s.created_on ?? ""), modifiedOn: String(s.modified_on ?? "") })) : null,
      workers: workers.list,
      workersFrom: workers.from,
      kv: count2(kv),
      d1: count2(d1),
      r2: count2(r2, (x) => x?.buckets),
      pages: count2(pages),
      domains: registrar.ok && Array.isArray(registrar.result) ? registrar.result.map((d) => ({
        name: String(d.domain_name ?? ""),
        createdAt: String(d.created_at ?? ""),
        expiresAt: String(d.expires_at ?? ""),
        autoRenew: d.auto_renew === true
      })) : null,
      extras: Object.fromEntries(await extrasJob)
    };
  }
  __name(collectAccount, "collectAccount");
  async function collectWorkers(id) {
    const s = (await gql(`{viewer{accounts(filter:{accountTag:"${id}"}){settings{workersInvocationsAdaptive{enabled maxDuration notOlderThan}}}}}`))?.viewer?.accounts?.[0]?.settings?.workersInvocationsAdaptive;
    const notOlderThan = s?.notOlderThan > 0 ? s.notOlderThan : 90 * DAY;
    const maxDuration = s?.maxDuration > 0 ? s.maxDuration : 30 * DAY;
    const from = Math.max(yearStart, nowSec - notOlderThan + DAY);
    const step = Math.max(DAY, maxDuration - DAY);
    const all = [];
    for (let a = from; a <= endSec; a += step) all.push([a, Math.min(endSec + 1, a + step)]);
    const windows = all.slice(-4);
    const merged = /* @__PURE__ */ new Map();
    let earliest = null;
    await Promise.all(
      windows.map(async ([a, b]) => {
        const data = await gql(
          `{viewer{accounts(filter:{accountTag:"${id}"}){workersInvocationsAdaptive(limit:1000,filter:{datetime_geq:"${isoOf(a)}",datetime_lt:"${isoOf(b)}"}){dimensions{scriptName} sum{requests errors subrequests} quantiles{cpuTimeP50}}}}}`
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
          w.cpuWeight += num(row.quantiles?.cpuTimeP50) * r;
          merged.set(name, w);
        }
      })
    );
    if (earliest === null) return { list: null, from: null };
    const list = [...merged.values()].map(({ cpuWeight, ...w }) => ({ ...w, cpuP50: w.requests ? cpuWeight / w.requests : 0 }));
    return { list, from: dateOf(earliest) };
  }
  __name(collectWorkers, "collectWorkers");
}
__name(collect, "collect");
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
__name(num, "num");
function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
__name(chunk, "chunk");
function dateOf(sec) {
  return new Date(sec * 1e3).toISOString().slice(0, 10);
}
__name(dateOf, "dateOf");
function isoOf(sec) {
  return new Date(sec * 1e3).toISOString().slice(0, 19) + "Z";
}
__name(isoOf, "isoOf");
function splitWindow(from, to, maxDuration) {
  const step = Math.max(DAY, maxDuration - DAY);
  const out = [];
  for (let a = from; a <= to; a += step + DAY) out.push([a, Math.min(to, a + step)]);
  return out;
}
__name(splitWindow, "splitWindow");

// src/demo.ts
function rng(seed) {
  return () => {
    seed = seed * 1664525 + 1013904223 >>> 0;
    return seed / 2 ** 32;
  };
}
__name(rng, "rng");
function demoRaw(now = /* @__PURE__ */ new Date("2026-11-28T17:00:00Z")) {
  const rand = rng(7);
  const year = now.getUTCFullYear();
  const from = Date.UTC(year, 0, 1);
  const zones = [
    { name: "uber-for-dogs.example", base: 9200, plan: "Free Website", created: `${year}-02-11` },
    { name: "is-it-friday-yet.example", base: 4100, plan: "Free Website", created: "2024-06-02" },
    { name: "blockchain-but-for-soup.example", base: 2300, plan: "Free Website", created: `${year}-05-19` },
    { name: "my-startup-final-v3.example", base: 800, plan: "Free Website", created: "2023-01-09" },
    { name: "definitely-not-a-side-project.example", base: 12, plan: "Free Website", created: `${year}-08-30` },
    { name: "will-finish-this-weekend.example", base: 0, plan: "Free Website", created: `${year}-09-14` },
    { name: "ai-for-my-fridge.example", base: 0, plan: "Free Website", created: `${year}-10-03` },
    { name: "this-one-is-different.example", base: 0, plan: "Free Website", created: `${year}-10-21` },
    { name: "todo-add-landing-page.example", base: 0, plan: "Free Website", created: `${year}-11-02` }
  ];
  const countryMix = [
    ["US", 0.46],
    ["DE", 0.11],
    ["GB", 0.09],
    ["IN", 0.07],
    ["BR", 0.05],
    ["JP", 0.04],
    ["CA", 0.04],
    ["FR", 0.03],
    ["AU", 0.03],
    ["NL", 0.02],
    ["SG", 0.02],
    ["MX", 0.01],
    ["SE", 0.01],
    ["PL", 0.01],
    ["ZA", 0.01]
  ];
  const http = {};
  const rawZones = zones.map((z, i) => {
    const id = (i + 1).toString(16).padStart(32, "0");
    const days = [];
    let total = 0;
    for (let t = from, n = 0; t <= now.getTime(); t += 864e5, n++) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (date < z.created) continue;
      const weekday = new Date(t).getUTCDay();
      const weekend = weekday === 0 || weekday === 6 ? 0.7 : 1;
      const growth = 0.6 + n / 400;
      const spike = i === 0 && date === `${year}-03-14` ? 11 : 1;
      const requests = Math.round(z.base * weekend * growth * spike * (0.75 + rand() * 0.5));
      if (!requests) continue;
      total += requests;
      days.push({
        date,
        requests,
        bytes: requests * (18e3 + Math.round(rand() * 9e3)),
        cachedRequests: Math.round(requests * (0.58 + rand() * 0.12)),
        cachedBytes: Math.round(requests * 14e3),
        threats: Math.round(requests * 4e-3 * rand()),
        pageViews: Math.round(requests * 0.21),
        uniques: Math.round(requests * 0.09),
        encryptedRequests: Math.round(requests * 0.97)
      });
    }
    http[id] = {
      days,
      countries: countryMix.map(([code, share]) => ({ code, requests: Math.round(total * share), threats: 0 })),
      statuses: [
        { status: 200, requests: Math.round(total * 0.86) },
        { status: 304, requests: Math.round(total * 0.07) },
        { status: 301, requests: Math.round(total * 0.02) },
        { status: 404, requests: Math.round(total * 0.041) },
        { status: 403, requests: Math.round(total * 4e-3) },
        { status: 500, requests: Math.round(total * 2e-3) }
      ],
      browsers: [
        { name: "Chrome", pageViews: Math.round(total * 0.11) },
        { name: "Safari", pageViews: Math.round(total * 0.06) },
        { name: "Firefox", pageViews: Math.round(total * 0.02) },
        { name: "Edge", pageViews: Math.round(total * 0.01) }
      ],
      ipClasses: [
        { type: "noRecord", requests: Math.round(total * 0.66) },
        { type: "searchEngine", requests: Math.round(total * 0.27) },
        { type: "badHost", requests: Math.round(total * 0.05) },
        { type: "monitoringService", requests: Math.round(total * 0.02) }
      ],
      contentTypes: [
        { type: "json", requests: Math.round(total * 0.48) },
        { type: "html", requests: Math.round(total * 0.22) },
        { type: "js", requests: Math.round(total * 0.2) }
      ]
    };
    return { id, name: z.name, plan: z.plan, status: z.base === 0 && i % 2 ? "pending" : "active", createdOn: `${z.created}T00:00:00Z`, accountId: "a".repeat(32) };
  });
  const scripts = [
    ["do-not-deploy", `${year}-02-12`],
    ["friday-checker-final-final", "2024-06-02"],
    ["fix-prod-plz", `${year}-05-20`],
    ["test", `${year}-07-03`],
    ["test2", "2025-03-15"],
    ["hello-world-3", `${year}-10-01`],
    ["delete-me-later", `${year}-10-02`]
  ].map(([name, created]) => ({ name, createdOn: `${created}T00:00:00Z`, modifiedOn: `${year}-11-20T00:00:00Z` }));
  return {
    now: now.toISOString(),
    year,
    zones: rawZones,
    zoneTotal: rawZones.length,
    http,
    httpFrom: `${year}-01-01`,
    httpTo: now.toISOString().slice(0, 10),
    httpOk: rawZones.map((z) => z.id),
    httpLimitedByPlan: false,
    accounts: [
      {
        id: "a".repeat(32),
        name: "Demo",
        scripts,
        workers: [
          { name: "do-not-deploy", requests: 412300, errors: 380, subrequests: 61e3, cpuP50: 1900 },
          { name: "friday-checker-final-final", requests: 188420, errors: 12, subrequests: 0, cpuP50: 600 },
          { name: "test", requests: 30114, errors: 9911, subrequests: 30114, cpuP50: 8400 },
          { name: "fix-prod-plz", requests: 8640, errors: 3, subrequests: 17280, cpuP50: 3100 },
          { name: "hello-world-3", requests: 4, errors: 0, subrequests: 0, cpuP50: 300 }
        ],
        workersFrom: `${year}-08-31`,
        kv: 14,
        d1: 9,
        r2: 1,
        pages: 11,
        domains: [
          ...rawZones.map((z, i) => ({
            name: z.name,
            // Two of them were dragged over from an older registrar; the rest were impulse buys.
            createdAt: i === 1 ? "2019-03-02T00:00:00Z" : i === 3 ? "2021-11-26T00:00:00Z" : z.createdOn,
            expiresAt: `${year + 1}-0${i % 9 + 1}-15T00:00:00Z`,
            autoRenew: i % 3 !== 0
          })),
          ...["one-more-idea.example", "surely-this-one.example", "bought-at-2am.example"].map((name, i) => ({
            name,
            createdAt: `${year}-1${i % 2}-0${i + 1}T02:14:00Z`,
            expiresAt: `${year + 1}-1${i % 2}-0${i + 1}T02:14:00Z`,
            autoRenew: false
          }))
        ],
        extras: { tunnels: 3, accessApps: 1, turnstile: 2, queues: 1, durableObjects: 4, streamVideos: 0, images: 37, aiGateways: 2 }
      }
    ],
    notes: []
  };
}
__name(demoRaw, "demoRaw");

// src/index.ts
var TTL_SECONDS = 400 * 86400;
var ID_RE = /^[A-Za-z0-9]{12}$/;
var OAUTH_AUTHORIZE = "https://dash.cloudflare.com/oauth2/auth";
var OAUTH_TOKEN = "https://dash.cloudflare.com/oauth2/token";
var OAUTH_REVOKE = "https://dash.cloudflare.com/oauth2/revoke";
var OAUTH_SCOPES = [
  "zone.read",
  "analytics.read",
  "account-analytics.read",
  "workers-scripts.metadata_read",
  "workers-kv-storage.metadata_read",
  "workers-r2.metadata_read",
  "d1.metadata_read",
  "pages.metadata_read",
  "registrar-domains.read",
  "argotunnel.read",
  "access-app.read",
  "challenge-widgets.read",
  "queues.metadata_read",
  "stream.metadata_read",
  "images.metadata_read",
  "aig.metadata_read"
];
var OAUTH_COOKIE = "wrapped_oauth";
var SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
};
function count(env, event, a = "", b = "") {
  try {
    env.STATS?.writeDataPoint({ indexes: [event], blobs: [event, a, b], doubles: [1] });
  } catch {
  }
}
__name(count, "count");
var UserError = class extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
  status;
  code;
  static {
    __name(this, "UserError");
  }
};
var index_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/api/wrapped" && request.method === "POST") return await createFromForm(request, env);
      if (path === "/api/config" && request.method === "GET") return json({ login: !!env.OAUTH_CLIENT_ID && env.LOGIN_ENABLED === "true" });
      const card = path.match(/^\/api\/wrapped\/([^/]+)\/card$/);
      if (card && request.method === "PUT") return await saveCard(card[1], request, env);
      const cardImage = path.match(/^\/w\/([^/]+)\/card\.png$/);
      if (cardImage && request.method === "GET") return await serveCard(cardImage[1], request, env);
      const api = path.match(/^\/api\/wrapped\/([^/]+)$/);
      if (api && request.method === "GET") return await read(api[1], env);
      if (api && request.method === "DELETE") return await remove(api[1], request, env);
      if (path === "/oauth/login" && request.method === "GET") return await oauthLogin(url, env);
      if (path === "/oauth/callback" && request.method === "GET") return await oauthCallback(request, url, env);
      const page = path.match(/^\/w\/([^/]+)\/?$/);
      if (page && request.method === "GET") return await storyPage(page[1], request, env);
      if (path.startsWith("/api/") || path.startsWith("/oauth/")) return json({ error: "Not found" }, 404);
      return env.ASSETS.fetch(request);
    } catch {
      return json({ error: "Something went wrong on our side. Try again in a minute." }, 500);
    }
  }
};
async function rateLimit(request, env) {
  if (!env.CREATE_LIMITER) return;
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.CREATE_LIMITER.limit({ key: ip });
  if (!success) throw new UserError("Too many tries. Wait a minute and go again.", 429, "slow_down");
}
__name(rateLimit, "rateLimit");
async function createWrapped(token, name, hideNames, tone, env) {
  let wrapped;
  try {
    const debug = env.DEBUG_ERRORS === "1" ? (m) => console.log("[collect]", m) : void 0;
    wrapped = build(await collect(token, /* @__PURE__ */ new Date(), fetch, debug), { name, hideNames, tone });
  } catch (err) {
    if (err instanceof TokenError) throw new UserError(err.message, 400, "rejected");
    throw new UserError("Could not read your Cloudflare account. Try again in a minute.", 502, "unreachable");
  }
  if (!wrapped.http && !wrapped.workers && !wrapped.zones.count && !wrapped.domains) {
    throw new UserError("That worked, but there are no sites or Workers to see. Check which account and permissions you granted.", 400, "empty");
  }
  const id = randomId(12);
  const deleteKey = randomId(32);
  const stored = { wrapped, deleteHash: await sha256(deleteKey) };
  try {
    await env.WRAPS.put(`w:${id}`, JSON.stringify(stored), { expirationTtl: TTL_SECONDS });
  } catch {
    throw new UserError("We have made as many Wrappeds as we can store today. Come back tomorrow.", 503, "full");
  }
  return { id, deleteKey };
}
__name(createWrapped, "createWrapped");
async function createFromForm(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Forbidden" }, 403);
  try {
    await rateLimit(request, env);
    const body = await request.json().catch(() => null);
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    if (!/^[A-Za-z0-9_-]{30,200}$/.test(token)) {
      throw new UserError("That doesn't look like a Cloudflare API token. Paste the token shown right after you create it.", 400, "format");
    }
    const made = await createWrapped(token, cleanName(body?.name), body?.hideNames !== false, cleanTone(body?.tone), env);
    count(env, "created", "token", cleanTone(body?.tone));
    return json(made, 201);
  } catch (err) {
    if (err instanceof UserError) {
      count(env, "create_failed", "token", err.code);
      return json({ error: err.message }, err.status);
    }
    throw err;
  }
}
__name(createFromForm, "createFromForm");
async function oauthLogin(url, env) {
  if (!env.OAUTH_CLIENT_ID) return redirect("/?error=login_off");
  count(env, "login_started");
  const state = randomId(32);
  const verifier = randomId(64);
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const pending = { state, verifier, name: cleanName(url.searchParams.get("name")), hideNames: url.searchParams.get("show") !== "1", tone: cleanTone(url.searchParams.get("tone")) };
  const to = new URL(OAUTH_AUTHORIZE);
  to.search = new URLSearchParams({
    response_type: "code",
    client_id: env.OAUTH_CLIENT_ID,
    redirect_uri: `${url.origin}/oauth/callback`,
    scope: OAUTH_SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256"
  }).toString();
  return redirect(to.toString(), {
    "Set-Cookie": `${OAUTH_COOKIE}=${base64url(new TextEncoder().encode(JSON.stringify(pending)))}; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`
  });
}
__name(oauthLogin, "oauthLogin");
async function oauthCallback(request, url, env) {
  const clear = { "Set-Cookie": `${OAUTH_COOKIE}=; Path=/oauth; Max-Age=0; HttpOnly; Secure; SameSite=Lax` };
  const fail = /* @__PURE__ */ __name((code2) => {
    count(env, "create_failed", "login", code2);
    return redirect(`/?error=${code2}`, clear);
  }, "fail");
  if (!env.OAUTH_CLIENT_ID) return fail("login_off");
  if (url.searchParams.get("error")) return fail(url.searchParams.get("error") === "access_denied" ? "denied" : "login_failed");
  const cookie = (request.headers.get("Cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${OAUTH_COOKIE}=([A-Za-z0-9_-]+)`))?.[1];
  let pending = null;
  try {
    pending = cookie ? JSON.parse(new TextDecoder().decode(fromBase64url(cookie))) : null;
  } catch {
  }
  const code = url.searchParams.get("code");
  if (!pending || !code || !pending.state || pending.state !== url.searchParams.get("state")) return fail("login_failed");
  let token = "";
  try {
    await rateLimit(request, env);
    const res = await fetch(OAUTH_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: `${url.origin}/oauth/callback`,
        client_id: env.OAUTH_CLIENT_ID,
        code_verifier: pending.verifier
      })
    });
    const body = await res.json().catch(() => null);
    token = typeof body?.access_token === "string" ? body.access_token : "";
    if (!res.ok || !token) {
      if (env.DEBUG_ERRORS === "1") console.log("[oauth] token exchange failed", res.status, body?.error, body?.error_description);
      return fail("login_failed");
    }
    const { id, deleteKey } = await createWrapped(token, cleanName(pending.name), pending.hideNames !== false, cleanTone(pending.tone), env);
    count(env, "created", "login", cleanTone(pending.tone));
    return redirect(`/w/${id}#k=${deleteKey}`, clear);
  } catch (err) {
    if (err instanceof UserError) return fail(err.code);
    return fail("unreachable");
  } finally {
    if (token) {
      await fetch(OAUTH_REVOKE, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, client_id: env.OAUTH_CLIENT_ID })
      }).catch(() => {
      });
    }
  }
}
__name(oauthCallback, "oauthCallback");
async function load(id, env) {
  const demo = id.match(/^demo(?:-(vibes|plain))?$/);
  if (demo) return { wrapped: build(demoRaw(), { name: "Dana", hideNames: false, tone: cleanTone(demo[1]) }), deleteHash: "" };
  if (!ID_RE.test(id)) return null;
  return env.WRAPS.get(`w:${id}`, "json");
}
__name(load, "load");
async function read(id, env) {
  const stored = await load(id, env);
  if (!stored) return json({ error: "This Wrapped doesn't exist, or its owner deleted it." }, 404);
  count(env, "viewed", id.startsWith("demo") ? "demo" : "real", stored.wrapped.tone);
  return json(stored.wrapped, 200, { "Cache-Control": "private, max-age=60" });
}
__name(read, "read");
async function remove(id, request, env) {
  const stored = ID_RE.test(id) ? await env.WRAPS.get(`w:${id}`, "json") : null;
  if (!stored) return json({ error: "Not found" }, 404);
  const key = request.headers.get("X-Delete-Key") ?? "";
  if (!key || await sha256(key) !== stored.deleteHash) return json({ error: "Only the person who made this can delete it." }, 403);
  await Promise.all([env.WRAPS.delete(`w:${id}`), env.WRAPS.delete(`c:${id}`)]);
  count(env, "deleted");
  return json({ deleted: true });
}
__name(remove, "remove");
var CARD_MAX_BYTES = 6e5;
async function saveCard(id, request, env) {
  const stored = ID_RE.test(id) ? await env.WRAPS.get(`w:${id}`, "json") : null;
  if (!stored) return json({ error: "Not found" }, 404);
  const key = request.headers.get("X-Delete-Key") ?? "";
  if (!key || await sha256(key) !== stored.deleteHash) return json({ error: "Forbidden" }, 403);
  try {
    await rateLimit(request, env);
  } catch {
    return json({ error: "Slow down" }, 429);
  }
  if (Number(request.headers.get("Content-Length") ?? 0) > CARD_MAX_BYTES) return json({ error: "Too large" }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
  if (bytes.length > CARD_MAX_BYTES || bytes.length < 33 || !png || view.getUint32(16) !== 1200 || view.getUint32(20) !== 630) {
    return json({ error: "Not a valid card image" }, 400);
  }
  await env.WRAPS.put(`c:${id}`, bytes, { expirationTtl: TTL_SECONDS });
  return json({ saved: true });
}
__name(saveCard, "saveCard");
async function serveCard(id, request, env) {
  const image = ID_RE.test(id) ? await env.WRAPS.get(`c:${id}`, "arrayBuffer") : null;
  if (!image) return env.ASSETS.fetch(new Request(new URL("/og.png", request.url)));
  return new Response(image, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" }
  });
}
__name(serveCard, "serveCard");
async function storyPage(id, request, env) {
  const stored = await load(id, env);
  const page = await env.ASSETS.fetch(new Request(new URL("/story", request.url)));
  const headers = new Headers(page.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  headers.set("Cache-Control", "no-cache");
  headers.delete("ETag");
  if (!stored) return new Response(page.body, { status: 404, headers });
  const w = stored.wrapped;
  const who = w.name ? `${w.name}'s` : "A";
  const title = `${who} ${w.year} on Cloudflare, Wrapped`;
  const description = w.http ? `${compact(w.http.requests)} requests, ${w.http.countryCount} ${w.http.countryCount === 1 ? "country" : "countries"}, and one verdict: ${w.persona.title}.` : `The verdict: ${w.persona.title}.`;
  return new HTMLRewriter().on("title", { element: /* @__PURE__ */ __name((el) => void el.setInnerContent(title), "element") }).on('meta[property="og:title"]', { element: /* @__PURE__ */ __name((el) => void el.setAttribute("content", title), "element") }).on('meta[name="description"], meta[property="og:description"]', { element: /* @__PURE__ */ __name((el) => void el.setAttribute("content", description), "element") }).on('meta[property="og:image"], meta[name="twitter:image"]', { element: /* @__PURE__ */ __name((el) => void el.setAttribute("content", `${new URL(request.url).origin}/w/${id}/card.png`), "element") }).on('meta[property="og:url"]', { element: /* @__PURE__ */ __name((el) => void el.setAttribute("content", `${new URL(request.url).origin}/w/${id}`), "element") }).transform(new Response(page.body, { status: 200, headers }));
}
__name(storyPage, "storyPage");
function cleanTone(value) {
  return TONES.includes(value) ? value : "roast";
}
__name(cleanTone, "cleanTone");
function cleanName(value) {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>​-‏‪-‮⁦-⁩]/g, "").trim();
  return [...cleaned].slice(0, 30).join("").trim();
}
__name(cleanName, "cleanName");
function compact(n) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}
__name(compact, "compact");
function randomId(length) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;
  let out = "";
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    if (bytes[i] < limit) out += alphabet[bytes[i] % alphabet.length];
  }
  return out.length === length ? out : randomId(length);
}
__name(randomId, "randomId");
async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256, "sha256");
function base64url(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(base64url, "base64url");
function fromBase64url(text) {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}
__name(fromBase64url, "fromBase64url");
function redirect(location, headers = {}) {
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", ...headers } });
}
__name(redirect, "redirect");
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers }
  });
}
__name(json, "json");
export {
  OAUTH_SCOPES,
  index_default as default
};
//# sourceMappingURL=index.js.map
