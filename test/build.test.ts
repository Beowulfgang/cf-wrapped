import assert from "node:assert/strict";
import test from "node:test";
import { build } from "../src/build.ts";
import { collect, splitWindow, TokenError } from "../src/collect.ts";
import { demoRaw } from "../src/demo.ts";

test("demo account builds a full story", () => {
  const w = build(demoRaw(), { name: "Dana", hideNames: false });
  assert.ok(w.http);
  assert.equal(w.http.daily.length, w.http.days);
  assert.equal(w.http.daily.reduce((a, b) => a + b, 0), w.http.requests);
  assert.equal(w.http.busiest?.date, "2026-03-14");
  assert.equal(w.zones.count, 9);
  assert.equal(w.zones.idle, 4);
  assert.equal(w.zones.top[0].name, "uber-for-dogs.example");
  assert.equal(w.workers?.count, 7);
  assert.ok(w.persona.title);
  assert.equal(w.tone, "roast");
  assert.ok(w.persona.blurbs.roast && w.persona.blurbs.vibes && w.persona.blurbs.plain);
  assert.equal(build(demoRaw(), { name: "", hideNames: true, tone: "vibes" }).tone, "vibes");
});

test("hiding names keeps real names out of the stored result", () => {
  const json = JSON.stringify(build(demoRaw(), { name: "", hideNames: true }));
  assert.ok(!json.includes(".example"));
  assert.ok(!json.includes("uber-for-dogs"));
  assert.ok(!json.includes("do-not-deploy"));
  assert.ok(json.includes("Site 1"));
});

test("an empty account still builds", () => {
  const raw = { ...demoRaw(), zones: [], zoneTotal: 0, http: {}, httpFrom: null, httpTo: null, httpOk: [], accounts: [] };
  const w = build(raw, { name: "", hideNames: true });
  assert.equal(w.http, null);
  assert.equal(w.workers, null);
  assert.equal(w.persona.key, "tinkerer");
});

test("splitWindow covers the range without overlap", () => {
  const day = 86_400;
  const parts = splitWindow(0, 100 * day, 30 * day);
  assert.equal(parts[0][0], 0);
  assert.equal(parts.at(-1)![1], 100 * day);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i][0], parts[i - 1][1] + day);
});

test("a site is only called idle when its traffic was actually read", () => {
  const raw = demoRaw();
  const before = build(raw, { name: "", hideNames: true }).zones.idle;
  const idleId = raw.zones.find((z) => !raw.http[z.id].days.length)!.id;
  raw.httpOk = raw.httpOk.filter((id) => id !== idleId);
  assert.equal(build(raw, { name: "", hideNames: true }).zones.idle, before - 1);
});

test("ordinary Worker names are not flagged as lazy", () => {
  const raw = demoRaw();
  raw.accounts[0].scripts = ["template-renderer", "api-v2", "web3", "todo-api", "testimonials", "worker-router", "copyright-bot"]
    .map((name) => ({ name, createdOn: "", modifiedOn: "" }));
  assert.equal(build(raw, { name: "", hideNames: false }).workers?.lazyNames, 0);
});

test("a rejected token raises TokenError and is never placed in a URL", async () => {
  const seen: string[] = [];
  const fake = (async (url: any) => {
    seen.push(String(url));
    return new Response(JSON.stringify({ success: false, errors: [{ code: 1000 }] }), { status: 401 });
  }) as typeof fetch;
  await assert.rejects(() => collect("secret-token-value", new Date("2026-11-28T00:00:00Z"), fake), TokenError);
  assert.ok(seen.every((u) => !u.includes("secret-token-value")));
});

test("collect reads zones, traffic, workers and storage from the API", async () => {
  const zoneId = "1".repeat(32), accountId = "a".repeat(32);
  let calls = 0;
  const workerWindows: [string, string][] = [];
  const fake = (async (url: any, init?: any) => {
    calls++;
    const u = String(url);
    const ok = (result: unknown, extra = {}) => new Response(JSON.stringify({ success: true, result, ...extra }));
    if (u.includes("/graphql")) {
      const q = JSON.parse(init.body).query as string;
      if (q.includes("settings{httpRequests1dGroups")) return new Response(JSON.stringify({ data: { viewer: { zones: [{ zoneTag: zoneId, settings: { httpRequests1dGroups: { enabled: true, maxDuration: 31536000, notOlderThan: 2592000 } } }] } } }));
      if (q.includes("daily:httpRequests1dGroups")) {
        assert.ok(q.includes('date_geq:"2026-10-30"'), q);
        return new Response(JSON.stringify({ data: { viewer: { zones: [{ zoneTag: zoneId,
          daily: [{ dimensions: { date: "2026-11-01" }, sum: { requests: 10, bytes: 1000, cachedRequests: 4, cachedBytes: 400, threats: 1, pageViews: 3 }, uniq: { uniques: 2 } }],
          maps: [{ sum: { countryMap: [{ clientCountryName: "US", requests: 10, threats: 1 }], responseStatusMap: [{ edgeResponseStatus: 404, requests: 2 }], browserMap: [] } }] }] } } }));
      }
      if (q.includes("settings{workersInvocationsAdaptive")) return new Response(JSON.stringify({ data: null, errors: [{ message: "nope" }] }));
      if (q.includes("workersInvocationsAdaptive(")) { workerWindows.push([q.match(/datetime_geq:"([^"]+)"/)![1], q.match(/datetime_lt:"([^"]+)"/)![1]]); return new Response(JSON.stringify({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: [{ dimensions: { scriptName: "api" }, sum: { requests: 5, errors: 1, subrequests: 0 }, quantiles: { cpuTimeP50: 1000 } }] }] } } })); }
    }
    if (u.includes("/zones?")) return ok([{ id: zoneId, name: "x.example", plan: { name: "Free Website" }, created_on: "2026-02-01T00:00:00Z", account: { id: accountId, name: "A" } }], { result_info: { total_count: 1 } });
    if (u.endsWith("/accounts?per_page=20")) return ok([{ id: accountId, name: "A" }]);
    if (u.includes("/workers/scripts")) return ok([{ id: "api", created_on: "2026-03-01T00:00:00Z", modified_on: "2026-03-02T00:00:00Z" }]);
    if (u.includes("/r2/buckets")) return ok({ buckets: [{ name: "b" }] });
    if (u.includes("/kv/namespaces")) return ok([{ id: "k" }, { id: "k2" }], { result_info: { total_count: 2 } });
    if (u.includes("/d1/database")) return new Response(JSON.stringify({ success: false }), { status: 403 });
    if (u.includes("/pages/projects")) return ok([]);
    if (u.includes("/registrar/registrations")) return ok([{ domain_name: "x.example", created_at: "2020-01-01T00:00:00Z", expires_at: "2027-01-01T00:00:00Z", auto_renew: false }]);
    if (u.includes("/cfd_tunnel")) return ok([{ id: "t" }], { result_info: { total_count: 3 } });
    if (u.includes("/stream/storage-usage")) return ok({ videoCount: 12 });
    if (/access\/apps|challenges|queues|durable_objects|images|ai-gateway/.test(u)) return new Response(JSON.stringify({ success: false }), { status: 403 });
    throw new Error("unexpected " + u);
  }) as typeof fetch;
  const raw = await collect("t".repeat(40), new Date("2026-11-28T12:00:00Z"), fake);
  const w = build(raw, { name: "", hideNames: false });
  assert.equal(w.http?.requests, 10);
  assert.equal(w.http?.from, "2026-10-30");
  assert.equal(w.http?.status.notFound, 2);
  assert.equal(w.workers?.requests, 5 * workerWindows.length);
  workerWindows.sort();
  for (let i = 1; i < workerWindows.length; i++) assert.equal(workerWindows[i][0], workerWindows[i - 1][1]); // no gaps
  assert.equal(w.zones.idle, 0);
  assert.equal(w.http?.limitedByPlan, true);
  assert.deepEqual(w.inventory, { kv: 2, d1: null, r2: 1, pages: 0, tunnels: 3, streamVideos: 12 });
  assert.deepEqual(w.domains, { count: 1, boughtThisYear: 0, transferredIn: 1, oldestYear: 2020, autoRenewOff: 1, nextExpiry: "2027-01-01", tlds: 1 });
  assert.ok(!JSON.stringify(w.domains).includes("x.example"));
  assert.ok(calls < 46);
});
