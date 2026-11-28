// Made-up account used for the "see an example" link and for tests. No real data.
import type { Raw, RawDay, RawZoneHttp } from "./collect.ts";

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

export function demoRaw(now = new Date("2026-11-28T17:00:00Z")): Raw {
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
    { name: "todo-add-landing-page.example", base: 0, plan: "Free Website", created: `${year}-11-02` },
  ];
  const countryMix: [string, number][] = [
    ["US", 0.46], ["DE", 0.11], ["GB", 0.09], ["IN", 0.07], ["BR", 0.05], ["JP", 0.04], ["CA", 0.04], ["FR", 0.03],
    ["AU", 0.03], ["NL", 0.02], ["SG", 0.02], ["MX", 0.01], ["SE", 0.01], ["PL", 0.01], ["ZA", 0.01],
  ];
  const http: Record<string, RawZoneHttp> = {};
  const rawZones = zones.map((z, i) => {
    const id = (i + 1).toString(16).padStart(32, "0");
    const days: RawDay[] = [];
    let total = 0;
    for (let t = from, n = 0; t <= now.getTime(); t += 86_400_000, n++) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (date < z.created) continue;
      const weekday = new Date(t).getUTCDay();
      const weekend = weekday === 0 || weekday === 6 ? 0.7 : 1;
      const growth = 0.6 + n / 400;
      // One day in March the dog site hit the front page of something.
      const spike = i === 0 && date === `${year}-03-14` ? 11 : 1;
      const requests = Math.round(z.base * weekend * growth * spike * (0.75 + rand() * 0.5));
      if (!requests) continue;
      total += requests;
      days.push({
        date,
        requests,
        bytes: requests * (18_000 + Math.round(rand() * 9000)),
        cachedRequests: Math.round(requests * (0.58 + rand() * 0.12)),
        cachedBytes: Math.round(requests * 14_000),
        threats: Math.round(requests * 0.004 * rand()),
        pageViews: Math.round(requests * 0.21),
        uniques: Math.round(requests * 0.09),
        encryptedRequests: Math.round(requests * 0.97),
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
        { status: 403, requests: Math.round(total * 0.004) },
        { status: 500, requests: Math.round(total * 0.002) },
      ],
      browsers: [
        { name: "Chrome", pageViews: Math.round(total * 0.11) },
        { name: "Safari", pageViews: Math.round(total * 0.06) },
        { name: "Firefox", pageViews: Math.round(total * 0.02) },
        { name: "Edge", pageViews: Math.round(total * 0.01) },
      ],
      ipClasses: [
        { type: "noRecord", requests: Math.round(total * 0.66) },
        { type: "searchEngine", requests: Math.round(total * 0.27) },
        { type: "badHost", requests: Math.round(total * 0.05) },
        { type: "monitoringService", requests: Math.round(total * 0.02) },
      ],
      contentTypes: [
        { type: "json", requests: Math.round(total * 0.48) },
        { type: "html", requests: Math.round(total * 0.22) },
        { type: "js", requests: Math.round(total * 0.2) },
      ],
    };
    return { id, name: z.name, plan: z.plan, status: z.base === 0 && i % 2 ? "pending" : "active", createdOn: `${z.created}T00:00:00Z`, accountId: "a".repeat(32) };
  });

  const scripts = [
    ["do-not-deploy", `${year}-02-12`], ["friday-checker-final-final", "2024-06-02"], ["fix-prod-plz", `${year}-05-20`],
    ["test", `${year}-07-03`], ["test2", "2025-03-15"], ["hello-world-3", `${year}-10-01`],
    ["delete-me-later", `${year}-10-02`],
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
          { name: "do-not-deploy", requests: 412_300, errors: 380, subrequests: 61_000, cpuP50: 1900 },
          { name: "friday-checker-final-final", requests: 188_420, errors: 12, subrequests: 0, cpuP50: 600 },
          { name: "test", requests: 30_114, errors: 9_911, subrequests: 30_114, cpuP50: 8400 },
          { name: "fix-prod-plz", requests: 8_640, errors: 3, subrequests: 17_280, cpuP50: 3100 },
          { name: "hello-world-3", requests: 4, errors: 0, subrequests: 0, cpuP50: 300 },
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
            expiresAt: `${year + 1}-0${(i % 9) + 1}-15T00:00:00Z`,
            autoRenew: i % 3 !== 0,
          })),
          ...["one-more-idea.example", "surely-this-one.example", "bought-at-2am.example"].map((name, i) => ({
            name,
            createdAt: `${year}-1${i % 2}-0${i + 1}T02:14:00Z`,
            expiresAt: `${year + 1}-1${i % 2}-0${i + 1}T02:14:00Z`,
            autoRenew: false,
          })),
        ],
        extras: { tunnels: 3, accessApps: 1, turnstile: 2, queues: 1, durableObjects: 4, streamVideos: 0, images: 37, aiGateways: 2 },
      },
    ],
    notes: [],
  };
}
