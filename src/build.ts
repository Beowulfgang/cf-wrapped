// Turns raw Cloudflare numbers into the compact story that gets stored and shown.
import type { Raw } from "./collect.ts";

export type Tone = "roast" | "vibes" | "plain";
export const TONES: Tone[] = ["roast", "vibes", "plain"];

export interface Wrapped {
  v: 1;
  year: number;
  createdAt: string;
  name: string;
  hideNames: boolean;
  http: null | {
    from: string;
    to: string;
    days: number;
    requests: number;
    bytes: number;
    cachedRequests: number;
    cachedBytes: number;
    threats: number;
    pageViews: number;
    peakVisitors: number;
    /** True when the window is short only because of the plan's data retention. */
    limitedByPlan: boolean;
    /** One entry per day in the window: [requests]. Starts at `from`. */
    daily: number[];
    /** Average requests per weekday, Sun..Sat (averaged so short windows aren't skewed). */
    weekday: number[];
    busiest: { date: string; requests: number; timesAverage: number } | null;
    countries: { code: string; requests: number }[];
    countryCount: number;
    status: { ok: number; redirect: number; clientError: number; serverError: number; notFound: number };
    browsers: { name: string; pageViews: number }[];
    /** Requests served over HTTPS. */
    encryptedRequests: number;
    /** Requests from search engine crawlers, and from IPs Cloudflare considers shady. */
    crawlerRequests: number;
    shadyRequests: number;
    topContentType: { type: string; requests: number } | null;
  };
  zones: { count: number; newThisYear: number; /** Sites that got no traffic at all in the window. */ idle: number;
    /** Added to Cloudflare but the nameservers were never switched. */
    pending: number;
    /** On a paid plan. */
    paid: number;
    top: { name: string; requests: number; bytes: number }[] };
  workers: null | {
    count: number | null;
    newThisYear: number | null;
    from: string | null;
    requests: number;
    errors: number;
    subrequests: number;
    cpuP50: number;
    top: { name: string; requests: number }[];
    /** Scripts with names like "test" or "hello-world". The example is null when names are hidden. */
    lazyNames: number;
    lazyExample: string | null;
  };
  /** Domains registered through Cloudflare Registrar. Counts and dates only, never names. */
  domains: null | {
    count: number;
    boughtThisYear: number;
    /** Registered before the site was added to Cloudflare, so it was moved in from another registrar. */
    transferredIn: number;
    oldestYear: number | null;
    autoRenewOff: number;
    nextExpiry: string | null;
    tlds: number;
  };
  /** How many of each product exist. null means it could not be read. */
  inventory: Record<string, number | null>;
  /** The voice the creator picked. Viewers can switch; every tone's verdict text is included. */
  tone: Tone;
  persona: { key: string; title: string; blurbs: Record<Tone, string> };
  notes: string[];
}

export function build(raw: Raw, opts: { name: string; hideNames: boolean; tone?: Tone }): Wrapped {
  const yearPrefix = `${raw.year}-`;

  // ---- traffic ----
  const perDay = new Map<string, { requests: number; uniques: number }>();
  const totals = { requests: 0, bytes: 0, cachedRequests: 0, cachedBytes: 0, threats: 0, pageViews: 0 };
  const countries = new Map<string, number>();
  const browsers = new Map<string, number>();
  const status = { ok: 0, redirect: 0, clientError: 0, serverError: 0, notFound: 0 };
  let encryptedRequests = 0;
  let crawlerRequests = 0;
  let shadyRequests = 0;
  const contentTypes = new Map<string, number>();
  const shady = new Set(["badHost", "scan", "securityScanner", "tor", "greylist"]);
  const zoneTotals: { id: string; name: string; requests: number; bytes: number }[] = [];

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

  let http: Wrapped["http"] = null;
  if (raw.httpFrom && raw.httpTo && totals.requests > 0) {
    const daily: number[] = [];
    const weekday = [0, 0, 0, 0, 0, 0, 0];
    const weekdayDays = [0, 0, 0, 0, 0, 0, 0];
    let busiest: { date: string; requests: number } | null = null;
    let peakVisitors = 0;
    const end = Date.parse(raw.httpTo);
    for (let t = Date.parse(raw.httpFrom); t <= end; t += 86_400_000) {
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
      weekday: weekday.map((v, i) => (weekdayDays[i] ? Math.round(v / weekdayDays[i]) : 0)),
      busiest: busiest ? { ...busiest, timesAverage: round1(busiest.requests / average) } : null,
      countries: top(countries, 6).map(([code, requests]) => ({ code, requests })),
      countryCount: countries.size,
      status,
      browsers: top(browsers, 4).map(([name, pageViews]) => ({ name, pageViews })),
      encryptedRequests,
      crawlerRequests,
      shadyRequests,
      topContentType: top(contentTypes, 1).map(([type, requests]) => ({ type: type.slice(0, 20), requests }))[0] ?? null,
    };
  }

  // ---- workers and storage ----
  let scriptCount: number | null = null;
  let newScripts: number | null = null;
  const workerRows: { name: string; requests: number; errors: number; subrequests: number; cpuP50: number }[] = [];
  let workersFrom: string | null = null;
  let sawWorkerAnalytics = false;
  // Whole-name patterns only, so "testimonials" or "api-v2" are not called out.
  const lazy = /^(test[-_]?\d*|tmp|temp|foo|bar|asdf|untitled|worker|my-worker|new-worker|hello-?world([-_]?\d+)?|delete-?me.*|do-not-.*|.+-(final|copy|plz|old|tmp|test)|.+-final-.+)$/i;
  const lazyFound: string[] = [];
  const inventory: Wrapped["inventory"] = { kv: null, d1: null, r2: null, pages: null };
  const add = (key: string, n: number | null | undefined) => {
    if (n !== null && n !== undefined) inventory[key] = (inventory[key] ?? 0) + n;
  };
  const registered: { name: string; createdAt: string; expiresAt: string; autoRenew: boolean }[] = [];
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
    for (const k of ["kv", "d1", "r2", "pages"] as const) add(k, a[k]);
    for (const [k, n] of Object.entries(a.extras)) add(k, n);
    if (a.domains) {
      sawRegistrar = true;
      registered.push(...a.domains);
    }
  }
  workerRows.sort((x, y) => y.requests - x.requests);
  const wReq = sum(workerRows.map((w) => w.requests));
  const workers: Wrapped["workers"] =
    scriptCount || wReq > 0
      ? {
          count: scriptCount,
          newThisYear: newScripts,
          from: sawWorkerAnalytics ? workersFrom : null,
          requests: wReq,
          errors: sum(workerRows.map((w) => w.errors)),
          subrequests: sum(workerRows.map((w) => w.subrequests)),
          cpuP50: wReq ? sum(workerRows.map((w) => w.cpuP50 * w.requests)) / wReq : 0,
          top: workerRows
            .filter((w) => w.requests > 0)
            .slice(0, 5)
            .map((w, i) => ({ name: opts.hideNames ? `Worker ${i + 1}` : w.name, requests: w.requests })),
          lazyNames: lazyFound.length,
          lazyExample: opts.hideNames ? null : (lazyFound[0] ?? null),
        }
      : null;

  let domains: Wrapped["domains"] = null;
  if (sawRegistrar && registered.length) {
    const zoneAdded = new Map(raw.zones.map((z) => [z.name, Date.parse(z.createdOn)]));
    const years = registered.map((d) => Number(d.createdAt.slice(0, 4))).filter((y) => y > 1990);
    const upcoming = registered.map((d) => d.expiresAt.slice(0, 10)).filter((d) => d > raw.now.slice(0, 10)).sort();
    domains = {
      count: registered.length,
      boughtThisYear: registered.filter((d) => d.createdAt.startsWith(yearPrefix)).length,
      transferredIn: registered.filter((d) => {
        const added = zoneAdded.get(d.name);
        return added !== undefined && Date.parse(d.createdAt) < added - 2 * 86_400_000;
      }).length,
      oldestYear: years.length ? Math.min(...years) : null,
      autoRenewOff: registered.filter((d) => !d.autoRenew).length,
      nextExpiry: upcoming[0] ?? null,
      tlds: new Set(registered.map((d) => d.name.split(".").slice(1).join("."))).size,
    };
  }

  const okZones = new Set(raw.httpOk);
  const zonesOut: Wrapped["zones"] = {
    count: raw.zoneTotal,
    newThisYear: raw.zones.filter((z) => z.createdOn.startsWith(yearPrefix)).length,
    pending: raw.zones.filter((z) => z.status === "pending").length,
    paid: raw.zones.filter((z) => z.plan && !/free/i.test(z.plan)).length,
    idle: http ? zoneTotals.filter((z) => z.requests === 0 && okZones.has(z.id)).length : 0,
    top: zoneTotals
      .filter((z) => z.requests > 0)
      .sort((x, y) => y.requests - x.requests)
      .slice(0, 5)
      .map((z, i) => ({ name: opts.hideNames ? `Site ${i + 1}` : z.name, requests: z.requests, bytes: z.bytes })),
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
    notes: raw.notes,
  };
}

function pickPersona(
  http: Wrapped["http"],
  zones: Wrapped["zones"],
  workers: Wrapped["workers"],
  inv: Wrapped["inventory"],
  domains: Wrapped["domains"],
): Wrapped["persona"] {
  const cacheRate = http && http.requests ? http.cachedRequests / http.requests : 0;
  const storage = (inv.kv ?? 0) + (inv.d1 ?? 0) + (inv.r2 ?? 0);
  const scripts = workers?.count ?? 0;
  const p = (key: string, title: string, roast: string, vibes: string, plain: string): Wrapped["persona"] => ({ key, title, blurbs: { roast, vibes, plain } });
  const candidates: [number, Wrapped["persona"]][] = [
    [
      http && http.requests > 5000 && workers && workers.requests > http.requests * 0.5 ? 4 : scripts >= 8 ? 3 : 0,
      p("worker-bee", "The Worker Bee",
        "You saw a problem and wrote a function. Then another. At this point the functions are calling each other and nobody is in charge.",
        "You see a problem and you ship a function for it. Small, sharp tools, running everywhere at once. That is real craft.",
        "Most of what you run is Workers code at the edge."),
    ],
    [
      cacheRate >= 0.6 && http!.requests > 5000 ? 3.5 : 0,
      p("cache-whisperer", "The Cache Whisperer",
        "Your best performance trick is making sure your own code runs as little as possible. Honestly, wise.",
        "Most of your visitors got an instant answer from the edge. Fast for them, gentle on your servers. Beautifully done.",
        "Most of your requests are served from cache."),
    ],
    [
      zones.idle >= 3 ? 3.6 : zones.count >= 10 || (domains?.count ?? 0) >= 10 ? 3.2 : zones.count >= 6 ? 2 : 0,
      p("domain-collector", "The Domain Collector",
        "Other people have hobbies. You have renewal fees. Every idea got a domain and most of them got nothing else.",
        "Every idea you have gets a home. Some are still waiting for their moment, and that is what optimism looks like.",
        "You manage a large number of domains."),
    ],
    [
      http && http.threats > 1000 && http.threats / http.requests > 0.01 ? 3.4 : 0,
      p("bouncer", "The Bouncer",
        "A suspicious share of your audience is people trying to break in. You are popular, just not in the way you hoped.",
        "Plenty of bad traffic came knocking and none of it got in. Your visitors were safe all year because of choices you made.",
        "A notable share of your traffic was blocked as threats."),
    ],
    [
      http && http.countryCount >= 100 ? 3 : 0,
      p("globetrotter", "The Globetrotter",
        "Traffic from over a hundred countries. Most of it was bots on a world tour, but it still counts on a map.",
        "People in over a hundred countries saw something you made this year. That is a genuinely global audience.",
        "Your traffic came from more than 100 countries."),
    ],
    [
      storage >= 8 ? 2.5 : 0,
      p("data-hoarder", "The Data Hoarder",
        "Buckets, databases, key-value stores. You have somewhere to put everything and no idea what is in any of it.",
        "Buckets, databases, key-value stores: you built real systems with real state. That is the hard part, and you did it.",
        "You use a lot of storage products: KV, D1 and R2."),
    ],
    [
      zones.newThisYear + (workers?.newThisYear ?? 0) >= 6 ? 2.8 : 0,
      p("serial-shipper", "The Serial Shipper",
        "You started something new roughly every time you got bored. Finishing one remains, technically, an option.",
        "You kept starting new things all year. Most people never start one. Keep going.",
        "You launched many new sites and Workers this year."),
    ],
    [
      http && http.requests >= 1_000_000 ? 2.2 : 0,
      p("crowd-pleaser", "The Crowd Pleaser",
        "Seven figures of requests. Somebody actually uses this stuff, and frankly we are as surprised as you are.",
        "Over a million requests. People rely on what you built, every minute of every day.",
        "Your sites served more than a million requests."),
    ],
    [
      (inv.tunnels ?? 0) >= 2 ? 3.3 : 0,
      p("homelabber", "The Homelabber",
        "There is a computer in a closet somewhere doing the work of a $5 server, and you tunnelled it to the internet on purpose. Your power bill knows.",
        "You run your own hardware and connect it to the world yourself. Curious, capable, and fully in control of your stack.",
        "You run several Cloudflare Tunnels to your own infrastructure."),
    ],
    [
      (inv.accessApps ?? 0) >= 3 ? 3.1 : 0,
      p("gatekeeper", "The Gatekeeper",
        "Everything you run sits behind a login screen. Either you are very secure or nobody else was ever going to visit anyway.",
        "You put a proper front door on everything you run. Careful, deliberate, and looking out for the people who depend on you.",
        "You protect several applications with Cloudflare Access."),
    ],
    [
      http && http.requests > 5000 && http.crawlerRequests / http.requests > 0.3 ? 3.45 : 0,
      p("bot-whisperer", "The Bot Whisperer",
        "Your most loyal audience is search engine crawlers. They read everything you publish. They have never once clicked subscribe.",
        "Search engines cannot stop reading your work. You made something easy to find, and that is how audiences begin.",
        "A large share of your traffic comes from search engine crawlers."),
    ],
    [
      1,
      p("tinkerer", "The Quiet Tinkerer",
        "A global network spanning hundreds of cities, on standby, for this. It is fine. We were not busy.",
        "Small, steady, and entirely yours. Not everything has to be web scale to be worth making.",
        "A small, steady setup."),
    ],
  ];
  candidates.sort((a, b) => b[0] - a[0]);
  return candidates[0][1];
}

function top(map: Map<string, number>, n: number): [string, number][] {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}
function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
