(() => {
  const app = document.getElementById("app");
  const id = location.pathname.split("/").filter(Boolean)[1] || "";
  const params = new URLSearchParams(location.search);
  const REPO = "https://github.com/Tim-Ferguson/cf-wrapped";
  const SLIDE_MS = 9000;
  const TONE_NAMES = { roast: "Roast", vibes: "Good vibes", plain: "Normie" };
  let TONE = "roast";
  /** Picks the copy for the current tone. */
  const T = (roast, vibes, plain) => (TONE === "vibes" ? vibes : TONE === "plain" ? plain : roast);

  // After "Log in with Cloudflare" the delete key arrives in the URL fragment (never sent to a server).
  const handed = location.hash.match(/^#k=([A-Za-z0-9]{32})$/);
  if (handed) {
    try { localStorage.setItem("wrapped-owner:" + id, handed[1]); } catch {}
    history.replaceState(null, "", location.pathname + location.search);
  }

  // ---------- formatting ----------
  const nf = new Intl.NumberFormat("en");
  const full = (n) => nf.format(Math.round(n));
  const sig3 = (v) => String(parseFloat(v.toPrecision(3)));
  function compact(n) {
    if (n < 10000) return full(n);
    const units = [[1e3, "K"], [1e6, "M"], [1e9, "B"], [1e12, "T"]];
    for (let i = 0; i < units.length; i++) {
      const v = n / units[i][0];
      if (v < 999.5 || i === units.length - 1) return sig3(v) + units[i][1];
    }
  }
  function bytes(n) {
    const units = ["B", "KB", "MB", "GB", "TB", "PB"];
    let i = 0;
    while (n >= 999.5 && i < units.length - 1) { n /= 1000; i++; }
    return (i === 0 ? Math.round(n) : sig3(n)) + " " + units[i];
  }
  const plural = (n, one, many) => `${full(n)} ${n === 1 ? one : many || one + "s"}`;
  const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const day = (iso, opts) => new Date(iso + "T12:00:00Z").toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC", ...opts });
  const regionNames = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
  function country(code) {
    let name = code;
    try { name = regionNames?.of(code) || code; } catch {}
    return name;
  }
  const flag = (code) => String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  // ---------- load ----------
  fetch("/api/wrapped/" + encodeURIComponent(id))
    .then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load this Wrapped.");
      return data;
    })
    .then(start)
    .catch((err) => {
      app.innerHTML = `<h1>Nothing to unwrap</h1><p class="line">${esc(err.message)}</p><a class="btn light" href="/">Make your own</a>`;
    });

  // ---------- slides ----------
  function buildSlides(w) {
    const slides = [];
    const h = w.http;
    const who = w.name ? esc(w.name) : null;
    const windowLabel = h
      ? `${day(h.from)} to ${day(h.to)}, ${w.year}${h.limitedByPlan ? ". That is as far back as Cloudflare keeps traffic history on your plan." : ""}`
      : "";
    const add = (theme, html, cls = "") => slides.push({ theme, html, cls });
    const stagger = (parts) => parts.filter(Boolean).map((p, i) => p.replace('class="', `style="--i:${i}" class="in `)).join("");
    const rank = (rows) => {
      const max = rows[0]?.value || 1;
      return `<ol class="rank">${rows.map((r, i) =>
        `<li style="--w:${(r.value / max) * 100}%"><span class="n">${i + 1}</span><span class="name">${r.label}</span><span class="v">${compact(r.value)}</span></li>`).join("")}</ol>`;
    };
    const tile = (value, label, fill) => `<div class="tile${fill ? " fill" : ""}"><b>${value}</b><span>${label}</span></div>`;

    add("t-orange", stagger([
      `<p class="kicker">Unofficial Wrapped for Cloudflare · ${w.year}</p>`,
      T(
        `<h1 class="big word">${who ? `${who},` : "Hello."}<br><span class="pop">${who ? "we need to talk" : "We need to talk"}</span><br>about your year.</h1>`,
        `<h1 class="big word">${who ? `${who},` : "Hello!"}<br><span class="pop">${who ? "what a year" : "What a year"}</span><br>you had.</h1>`,
        `<h1 class="big word">${who ? `${who},` : "Hello."}<br><span class="pop">${who ? "here is your year" : "Here is your year"}</span><br>on Cloudflare.</h1>`),
      `<p class="line">${T(
        "We watched every request. We have notes. Tap the right side when you are ready.",
        "Look at everything you built. Tap the right side and take it all in.",
        "Tap the right side to move on, the left side to go back.")}</p>`,
    ]));

    if (h) {
      const perMinute = h.requests / (h.days * 1440);
      const everyMinutes = Math.round(1 / perMinute);
      const rate = perMinute >= 1.5 ? `about ${full(perMinute)} a minute` : `roughly one every ${everyMinutes <= 1 ? "minute" : `${full(everyMinutes)} minutes`}`;
      add("t-ink", `<div class="cols"><div>${stagger([
        `<p class="kicker">Your sites answered</p>`,
        `<p class="big pop" data-count="${h.requests}">${compact(h.requests)}</p>`,
        `<p class="line">${h.requests === 1 ? "request" : "requests"}. ${T(
          h.requests >= 1e6
            ? `That is ${rate}. A healthy share were bots, and even the bots left without signing up.`
            : perMinute >= 1.5
              ? `That is ${rate}. Do not get excited. Most of them were robots checking if you were still alive.`
              : `That is ${rate}. A global network in hundreds of cities, on standby, for this.`,
          `That is ${rate}, and every one was somebody who wanted something you made.`,
          `That is ${rate} on average.`)}</p>`,
      ])}</div><div>${stagger([
        `<div class="chart">${spark(h.daily)}<div class="axis"><span>${day(h.from)}</span><span>${day(h.to)}</span></div></div>`,
        `<p class="small">${full(h.requests)} ${h.requests === 1 ? "request" : "requests"}, ${windowLabel}</p>`,
      ])}</div></div>`);

      if (h.busiest && h.days >= 7) {
        const x = h.busiest.timesAverage;
        add("t-pink", stagger([
          `<p class="kicker">Your biggest day</p>`,
          `<h2 class="big mid">${day(h.busiest.date, { weekday: "long" }).replace(",", "")}</h2>`,
          `<p class="line"><span class="pop">${full(h.busiest.requests)}</span> ${h.busiest.requests === 1 ? "request" : "requests"} in one day${T(
            x >= 4
              ? `, ${x}× a normal day. You peaked. You have been chasing that high ever since, and the chart shows it.`
              : x >= 1.5
                ? `, ${x}× a normal day. Either you went viral or you sat there refreshing. We know which. We will not say.`
                : `. Your best day ever was basically a regular day. Consistent. Like beige.`,
            x >= 1.5 ? `, ${x}× a normal day. The internet showed up for you, and everything held.` : `. Steady and dependable, day after day. That is harder than a spike.`,
            x >= 1.5 ? `, ${x}× your daily average.` : `, close to your daily average.`)}</p>`,
          h.peakVisitors ? `<p class="small">Most visitors in a single day, added up across your sites: ${full(h.peakVisitors)}</p>` : "",
        ]));
      }

      if (h.days >= 14) {
        const max = Math.max(...h.weekday, 1);
        const topDay = h.weekday.indexOf(max);
        const weekTotal = h.weekday.reduce((a, b) => a + b, 0) || 1;
        const weekend = (h.weekday[0] + h.weekday[6]) / weekTotal;
        const quip = T(
          topDay === 0 || topDay === 6
            ? "Your visitors only show up on weekends, like a gym membership in February."
            : topDay === 5
              ? "And yes, we saw the Friday deploys. Bold. Wrong, but bold."
              : topDay === 1
                ? "People open your site on Monday morning to avoid doing their actual job. You are a procrastination tool."
                : weekend < 0.2 ? "On weekends your traffic drops off a cliff. Even your users have better plans." : "Midweek, when people will click on literally anything.",
          topDay === 0 || topDay === 6 ? "People choose to spend their free time with what you made." : "That is when people needed you most, and you were there.",
          `Weekends made up ${Math.round(weekend * 100)}% of a typical week.`);
        add("t-blue", `<div class="cols"><div>${stagger([
          `<p class="kicker">Your weekly rhythm</p>`,
          `<h2 class="big mid"><span class="pop">${WEEKDAYS[topDay]}s</span></h2>`,
          `<p class="line">were your busiest day of the week. ${quip}</p>`,
        ])}</div><div class="in" style="--i:3"><div class="week">${h.weekday.map((v, i) =>
          `<div class="${i === topDay ? "top" : ""}"><i style="height:${Math.max(3, (v / max) * 100)}%;--i:${i}"></i>${WEEKDAYS[i].slice(0, 3)}</div>`).join("")}</div></div></div>`);
      }

      if (h.crawlerRequests || h.shadyRequests) {
        const crawl = pct(h.crawlerRequests, h.requests);
        const ct = h.topContentType;
        const ctShare = ct ? pct(ct.requests, h.requests) : 0;
        const ctQuip = !ct ? "" : T(/json|xml/i.test(ct.type) ? " You run an API and call it a website." : /html/i.test(ct.type) ? " Actual web pages. How retro." : /js|javascript/i.test(ct.type) ? " Mostly JavaScript. Of course it is." : /png|jpe?g|gif|webp|avif|svg/i.test(ct.type) ? " You are an image host with extra steps." : "", "", "");
        add("t-cream", stagger([
          `<p class="kicker">Who is actually visiting</p>`,
          `<h2 class="big mid"><span class="pop">${crawl}%</span> ${T("robots", "crawlers", "crawlers")}</h2>`,
          `<p class="line">${T(
            crawl >= 20
              ? `That share of your traffic was search engine crawlers. Your most devoted reader is a bot that reads everything and buys nothing.`
              : crawl >= 3
                ? `That share was search engine crawlers. They stop by, look around, and leave. Like everyone else.`
                : `Search engines barely crawl you. Even the robots have better places to be.`,
            crawl >= 3 ? `Search engines keep coming back to read your work. Being easy to find is how audiences start.` : `Nearly all of your traffic is real visitors, not crawlers. People came for you.`,
            `That share of requests came from search engine crawlers.`)}</p>`,
          `<div class="grid">
            ${tile(compact(h.shadyRequests), T(`${h.shadyRequests === 1 ? "request" : "requests"} from IPs with a bad reputation`, `shady ${h.shadyRequests === 1 ? "request" : "requests"} spotted and handled`, `${h.shadyRequests === 1 ? "request" : "requests"} from low-reputation IPs`), true)}
            ${tile(pct(h.encryptedRequests, h.requests) + "%", "served over HTTPS")}
            ${ct && ctShare ? tile(ctShare + "%", `of responses were ${esc(ct.type.toUpperCase())}.${ctQuip}`) : ""}
          </div>`,
        ]));
      }

      const cacheRate = pct(h.cachedRequests, h.requests);
      const floppies = h.bytes / 1.44e6;
      add("t-lime", `<div class="cols"><div>${stagger([
        `<p class="kicker">You shipped</p>`,
        `<p class="big mid pop">${bytes(h.bytes)}</p>`,
        `<p class="line">of data. ${T(
          `That is ${plural(floppies, "floppy disk")} of content nobody asked for.`,
          `That is ${plural(floppies, "floppy disk")} of things people came looking for.`,
          `That would fill ${plural(floppies, "floppy disk")}.`)}</p>`,
        `<p class="small">${T(
          cacheRate >= 50 ? `${cacheRate}% of requests were answered from cache before your code could get involved. Things went better that way. Draw your own conclusions.` : cacheRate >= 10 ? `Only ${cacheRate}% came from cache. Your origin did the rest the hard way, and it would like you to read about Cache-Control.` : `${cacheRate}% cached. Your origin answered nearly every request by hand, like a monk copying manuscripts.`,
          cacheRate >= 50 ? `${cacheRate}% came straight from cache: instant for your visitors and easy on your origin.` : `Your origin handled most of it directly and kept up all year. A real workhorse.`,
          `${cacheRate}% of requests (${compact(h.cachedRequests)}) were served from cache.`)}</p>`,
      ])}</div><div class="in" style="--i:4">${ring(cacheRate, "cached")}</div></div>`);

      if (h.countries.length) {
        const n = h.countryCount;
        add("t-violet", `<div class="cols"><div>${stagger([
          `<p class="kicker">Around the world</p>`,
          `<p class="big pop">${n}</p>`,
          `<p class="line">${n === 1 ? "country" : "countries"} sent you traffic. ${T(
            n >= 10 ? `Be honest: at least ${Math.round(n * 0.8)} of those were vulnerability scanners.` : n === 1 ? "Global network, local fame." : "World domination is going slowly.",
            n >= 10 ? "People all over the world found something you made." : "Every audience starts somewhere, and yours has started.",
            "")} ${esc(country(h.countries[0].code))} sent the most.</p>`,
        ])}</div><div class="in" style="--i:3">${rank(h.countries.slice(0, 5).map((c) => ({ label: `${flag(c.code)} ${esc(country(c.code))}`, value: c.requests })))}</div></div>`);
      }
    }

    if (w.zones.top.length >= 2) {
      const maxZ = w.zones.top[0].requests;
      const idle = w.zones.idle;
      const pending = w.zones.pending;
      const share = pct(maxZ, h ? h.requests : maxZ);
      add("t-orange", `<div class="cols"><div>${stagger([
        `<p class="kicker">Your top sites</p>`,
        `<h2 class="big word"><span class="pop">${esc(w.zones.top[0].name)}</span></h2>`,
        `<p class="line">${T(
          `carried ${share}% of all your traffic. ${idle >= 2
            ? `Meanwhile ${idle} of your domains got zero requests in that time. Not one. You are paying rent on vibes.`
            : idle === 1 ? "Meanwhile one of your domains got zero requests in that time. You know which one." : "The others are, respectfully, decoration."}${pending ? ` And ${pending === 1 ? "one is" : `${pending} are`} still “pending” because you never switched the nameservers.` : ""}`,
          `carried ${share}% of all your traffic. A star.${idle ? ` And ${idle === 1 ? "one more domain is" : `${idle} more domains are`} still waiting for ${idle === 1 ? "its" : "their"} moment.` : ""}`,
          `served ${share}% of your traffic.${idle ? ` ${plural(idle, "site")} had no traffic in this period.` : ""}${pending ? ` ${plural(pending, "site")} ${pending === 1 ? "is" : "are"} pending nameserver setup.` : ""}`)}</p>`,
      ])}</div><div class="in" style="--i:3">${rank(w.zones.top.map((z) => ({ label: esc(z.name), value: z.requests })))}</div></div>`);
    }

    const dm = w.domains;
    if (dm && dm.count) {
      const age = dm.oldestYear ? w.year - dm.oldestYear : 0;
      const b = dm.boughtThisYear, tr = dm.transferredIn;
      const lines = T(
        [
          b >= 3
            ? `${b} of them were bought this year. That is one every ${Math.max(1, Math.round(52 / b))} weeks. Selling domains at cost was meant to save you money, not enable you.`
            : b >= 1
              ? `${b === 1 ? "One was" : `${b} were`} bought this year. For a project. That is definitely happening.`
              : `None bought this year. Growth. Or the good names are gone.`,
          tr ? `${tr === 1 ? "One was" : `${tr} were`} moved here from another registrar. We know why. It was the renewal price.` : "",
        ].filter(Boolean).join(" "),
        [
          b ? `${b === 1 ? "One is" : `${b} are`} new this year. Every one is an idea with an address.` : `A steady collection, well looked after.`,
          tr ? `${tr === 1 ? "One was" : `${tr} were`} brought over from another registrar. Welcome home.` : "",
        ].filter(Boolean).join(" "),
        [`${b} registered this year.`, tr ? `${tr} transferred in from another registrar.` : ""].filter(Boolean).join(" "));
      add("t-ink", stagger([
        `<p class="kicker">${T("Your domain habit", "Your domain collection", "Your domains")}</p>`,
        `<h2 class="big mid"><span class="pop">${dm.count}</span> ${dm.count === 1 ? "domain" : "domains"}</h2>`,
        `<p class="line">registered through Cloudflare${dm.tlds > 1 ? `, across ${dm.tlds} different endings` : ""}. ${lines}</p>`,
        `<div class="grid">
          ${tile(full(b), `bought in ${w.year}`, true)}
          ${tr ? tile(full(tr), "transferred in") : ""}
          ${dm.autoRenewOff ? tile(full(dm.autoRenewOff), `with auto-renew off${T(dm.autoRenewOff > 1 ? ". Letting go, or living dangerously?" : ". Letting go?", "", "")}`) : ""}
          ${age >= 2 ? tile(String(dm.oldestYear), T(`your oldest. ${age} years of renewals. Has it launched?`, `your oldest. ${age} years and still going.`, `oldest registration`)) : ""}
          ${dm.nextExpiry ? tile(day(dm.nextExpiry), "next renewal date") : ""}
        </div>`,
      ]));
    }

    const wk = w.workers;
    if (wk && (wk.requests > 0 || wk.count)) {
      const errRate = wk.requests ? (wk.errors / wk.requests) * 100 : 0;
      const errText = errRate.toFixed(errRate < 10 ? 1 : 0);
      const since = wk.from ? `Worker numbers cover ${day(wk.from)} onward. Cloudflare keeps about three months of them.` : "";
      const lazyLine = wk.lazyNames
        ? T(
            `<p class="line">${wk.lazyExample ? `Also, you have a Worker called <span class="pop">${esc(wk.lazyExample)}</span> in production.` : `Also, ${wk.lazyNames === 1 ? "one of your Workers has" : `${wk.lazyNames} of your Workers have`} a name like “test” or “hello-world”.`} We are not angry. Just disappointed.</p>`,
            wk.lazyExample ? `<p class="line">And a Worker called <span class="pop">${esc(wk.lazyExample)}</span>? Honestly iconic.</p>` : "",
            "")
        : "";
      const left = wk.requests > 0
        ? [
            `<p class="kicker">Your Workers ran</p>`,
            `<p class="big pop" data-count="${wk.requests}">${compact(wk.requests)}</p>`,
            `<p class="line">${wk.requests === 1 ? "time" : "times"}${wk.count ? ` across ${plural(wk.count, "script")}` : ""}. ${T(
              errRate < 0.1 ? "Almost no errors, which is suspicious. Where are you hiding the try/catch?" : `${errText}% ended in an error. That is ${plural(wk.errors, "exception")} you never read.`,
              errRate < 0.1 ? "Practically zero errors. That is careful engineering." : `${(100 - errRate).toFixed(1)}% of those runs went perfectly.`,
              `${errRate < 0.1 ? "Under 0.1" : errText}% of runs ended in an error.`)}</p>`,
            lazyLine,
            `<p class="small">${wk.cpuP50 ? `A typical run used ${(wk.cpuP50 / 1000).toFixed(1)} ms of CPU. ` : ""}${since}</p>`,
          ]
        : [
            `<p class="kicker">Your Workers</p>`,
            `<p class="big pop">${wk.count}</p>`,
            `<p class="line">${wk.count === 1 ? "script" : "scripts"} deployed${wk.newThisYear ? `, ${wk.newThisYear === wk.count ? (wk.count === 1 ? "new this year" : "all new this year") : `${wk.newThisYear} new this year`}` : ""}.${wk.from ? T(` Nobody called ${wk.count === 1 ? "it" : "them"} lately. Not even you.`, ` Ready and waiting for ${wk.count === 1 ? "its" : "their"} first visitors.`, ` No invocations in the last three months.`) : ""}</p>`,
            lazyLine,
          ];
      add("t-pink", `<div class="cols"><div>${stagger(left)}</div>${wk.top.length ? `<div class="in" style="--i:4">${rank(wk.top.map((x) => ({ label: esc(x.name), value: x.requests })))}</div>` : ""}</div>`);
    }

    if (h && (h.status.notFound || h.threats || h.status.serverError)) {
      const s = h.status;
      const head = s.notFound
        ? [`<h2 class="big mid"><span class="pop" data-count="${s.notFound}">${compact(s.notFound)}</span> ${T(`wrong ${s.notFound === 1 ? "turn" : "turns"}`, `${s.notFound === 1 ? "detour" : "detours"}`, `${s.notFound === 1 ? "404" : "404s"}`)}</h2>`,
           `<p class="line">${T(
             "That is how many requests hit a 404. Bots keep asking for /wp-login.php. You do not run WordPress. It is the most attention your site gets.",
             "That is how many requests hit a 404, mostly bots poking at doors that were never there. Your site shrugged off every one.",
             "Requests that returned 404 Not Found.")}</p>`]
        : s.serverError >= h.threats
          ? [`<h2 class="big mid"><span class="pop">${compact(s.serverError)}</span> server ${s.serverError === 1 ? "error" : "errors"}</h2>`,
             `<p class="line">${T(
               "Requests that got a 5xx back. Somewhere, a user saw a blank page and assumed it was their wifi. It was not their wifi.",
               "A few requests hit a 5xx. It happens to everyone who actually ships.",
               "Requests that returned a 5xx status.")}</p>`]
          : [`<h2 class="big mid"><span class="pop">${compact(h.threats)}</span> ${h.threats === 1 ? "threat" : "threats"} blocked</h2>`,
             `<p class="line">${T(
               "Somebody is trying to break into this. We are as confused as you are about what they expect to find.",
               "Every one of them stopped at the door. Your visitors never noticed a thing.",
               "Requests blocked as threats.")}</p>`];
      add("t-blue", stagger([
        `<p class="kicker">${T("Not everything went to plan", "You held the line", "Errors and threats")}</p>`,
        ...head,
        `<div class="grid">
          ${tile(compact(h.threats), `${h.threats === 1 ? "threat" : "threats"} blocked`, true)}
          ${tile(compact(s.serverError), `server ${s.serverError === 1 ? "error" : "errors"} (5xx)`)}
          ${tile(pct(s.ok, h.requests) + "%", "of requests got a clean 2xx")}
        </div>`,
      ]));
    }

    const inv = w.inventory;
    const shelf = [
      [w.zones.count, "site", "sites"],
      [wk?.count, "Worker", "Workers"],
      [inv.pages, "Pages project", "Pages projects"],
      [inv.kv, "KV namespace", "KV namespaces"],
      [inv.d1, "D1 database", "D1 databases"],
      [inv.r2, "R2 bucket", "R2 buckets"],
      [inv.durableObjects, "Durable Object class", "Durable Object classes"],
      [inv.queues, "Queue", "Queues"],
      [inv.tunnels, "Tunnel", "Tunnels"],
      [inv.accessApps, "Access app", "Access apps"],
      [inv.turnstile, "Turnstile widget", "Turnstile widgets"],
      [inv.aiGateways, "AI Gateway", "AI Gateways"],
      [inv.streamVideos, "Stream video", "Stream videos"],
      [inv.images, "hosted image", "hosted images"],
    ].filter(([n]) => n);
    if (shelf.length >= 2) {
      const fresh = w.zones.newThisYear + (wk?.newThisYear || 0);
      const made = [w.zones.newThisYear ? plural(w.zones.newThisYear, "new site") : "", wk?.newThisYear ? plural(wk.newThisYear, "new Worker") : ""].filter(Boolean).join(" and ");
      const aside = T(
        inv.tunnels >= 1
          ? ` ${plural(inv.tunnels, "tunnel")} straight into a machine you own. Your ISP has questions.`
          : inv.d1 >= 3 ? ` And ${inv.d1} databases? One of them is called “test”, isn't it.`
          : inv.durableObjects >= 3 ? ` ${inv.durableObjects} Durable Object classes. You read one blog post and now everything is a tiny stateful server.`
          : inv.turnstile >= 1 ? ` ${plural(inv.turnstile, "Turnstile widget")}, because you do not trust your visitors. Given the robot numbers, fair.`
          : inv.aiGateways >= 1 ? ` And an AI Gateway, obviously. It is that kind of year.`
          : w.zones.paid === 0 && w.zones.count >= 3 ? ` All of it on the free plan. Respect.` : "",
        ` You are using ${shelf.length} different parts of the platform. That is range.`,
        "");
      add("t-cream", stagger([
        `<p class="kicker">Your toolbox</p>`,
        `<h2 class="big mid">${fresh ? `<span class="pop">${fresh}</span> new ${fresh === 1 ? "thing" : "things"} in ${w.year}` : `Everything you <span class="pop">run</span>`}</h2>`,
        `<p class="line">${fresh
          ? `${made}.${T(` Finishing ${fresh === 1 ? "it" : "one of them"} was also an option.`, " You never stopped building.", "")}`
          : T("Nothing new this year. Either everything is finished, or you have finally run out of ideas.", "Everything you built is still standing.", "No new sites or Workers this year.")}${aside}</p>`,
        `<div class="grid tight">${shelf.slice(0, 10).map(([n, one, many], i) => tile(full(n), n === 1 ? one : many, i === 0)).join("")}</div>`,
      ]));
    }

    add("t-violet", stagger([
      `<p class="kicker">${T("Our professional diagnosis", "And that makes you", "Your builder type")}</p>`,
      `<h2 class="big word"><span class="pop">${esc(w.persona.title)}</span></h2>`,
      `<p class="line">${esc(w.persona.blurbs[TONE])}</p>`,
    ]));

    add("t-lime", summaryHtml(w), "summary");
    return slides;
  }

  function summaryStats(w) {
    const h = w.http;
    const stats = [];
    if (h) {
      stats.push([compact(h.requests), h.requests === 1 ? "Request" : "Requests"], [bytes(h.bytes), "Data served"], [pct(h.cachedRequests, h.requests) + "%", "Cached"], [String(h.countryCount), h.countryCount === 1 ? "Country" : "Countries"]);
    }
    stats.push([full(w.zones.count), w.zones.count === 1 ? "Site" : "Sites"]);
    if (w.workers?.requests) stats.push([compact(w.workers.requests), "Worker runs"]);
    else if (w.workers?.count) stats.push([full(w.workers.count), w.workers.count === 1 ? "Worker" : "Workers"]);
    if (w.domains?.count) stats.push([full(w.domains.count), w.domains.count === 1 ? "Domain owned" : "Domains owned"]);
    if (h?.busiest) stats.push([day(h.busiest.date), "Biggest day"]);
    return stats;
  }

  function summaryHtml(w) {
    const owner = ownerKey();
    const tones = Object.keys(TONE_NAMES).map((t) =>
      t === TONE ? `<b>${TONE_NAMES[t]}</b>` : `<a href="${location.pathname}${t === w.tone ? "" : "?tone=" + t}">${TONE_NAMES[t]}</a>`).join(" · ");
    return `
      <div class="card in" style="--i:0" id="card">
        <h2>${w.name ? esc(w.name) + "'s" : "My"} ${w.year} <span>on Cloudflare</span></h2>
        <div class="stats">${summaryStats(w).map(([v, l]) => `<div><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("")}</div>
        <p class="verdict">Verdict: <b>${esc(w.persona.title)}</b>${w.zones.top[0] ? ` · Top site: ${esc(w.zones.top[0].name)}` : ""}</p>
      </div>
      <div class="actions in" style="--i:1" data-stop>
        <button class="btn" data-act="share">Share link</button>
        <button class="btn" data-act="save">Save image</button>
        <button class="btn ghost" data-act="replay">Replay</button>
        <a class="btn ghost" href="/">${id.startsWith("demo") ? "Make yours" : "Make another"}</a>
      </div>
      <p class="notes in" style="--i:2" data-stop>Watch it again as: ${tones}</p>
      ${owner ? `<div class="owner in" style="--i:2" data-stop>This one is yours. Anyone with the link can see it, and nobody can find it without the link. If you pasted an API token, <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener">delete it in Cloudflare</a> now. If you logged in with Cloudflare, access was already handed back. Changed your mind? <button data-act="delete">Delete this Wrapped</button>.</div>` : ""}
      ${w.notes.length ? `<p class="notes in" style="--i:3">${w.notes.map(esc).join(" ")}</p>` : ""}
      <p class="notes in" style="--i:3" data-stop>Unofficial fan project, not affiliated with Cloudflare. <a href="${REPO}" target="_blank" rel="noopener">Source code</a>.</p>`;
  }

  // ---------- charts ----------
  function spark(values) {
    // Bucket into at most 120 points so the shape reads well at any width.
    const buckets = Math.min(values.length, 120);
    const pts = [];
    for (let i = 0; i < buckets; i++) {
      const a = Math.floor((i * values.length) / buckets);
      const b = Math.max(a + 1, Math.floor(((i + 1) * values.length) / buckets));
      let s = 0;
      for (let j = a; j < b; j++) s += values[j];
      pts.push(s / (b - a));
    }
    const max = Math.max(...pts, 1);
    const W = 600, H = 200;
    const step = pts.length > 1 ? W / (pts.length - 1) : W;
    const d = pts.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(H - (v / max) * (H - 6)).toFixed(1)}`).join("");
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Requests per day over the period"><path class="area" d="${d}L${W},${H}L0,${H}Z"/></svg>`;
  }
  function ring(percent, label) {
    const r = 52, c = 2 * Math.PI * r;
    return `<svg class="ring" viewBox="0 0 120 120" data-percent="${percent}" data-label="${label}" role="img" aria-label="${percent}% ${label}">
      <circle class="track" cx="60" cy="60" r="${r}"/>
      <circle class="val" cx="60" cy="60" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - percent / 100)}" style="--full:${c}"/>
      <text x="60" y="56">${percent}%</text><text x="60" y="80" style="font-size:10px;letter-spacing:.1em">${label.toUpperCase()}</text></svg>`;
  }

  // ---------- player ----------
  function ownerKey() {
    try { return localStorage.getItem("wrapped-owner:" + id); } catch { return null; }
  }
  function shareUrl(w) {
    return location.origin + location.pathname + (TONE === w.tone ? "" : "?tone=" + TONE);
  }

  function start(w) {
    TONE = TONE_NAMES[params.get("tone")] ? params.get("tone") : TONE_NAMES[w.tone] ? w.tone : "roast";
    const slides = buildSlides(w);
    app.className = "story";
    app.innerHTML =
      `<div class="bars">${slides.map(() => "<i><b></b></i>").join("")}</div>
       <div class="topline"><span>Wrapped ${w.year}<em> · unofficial</em></span><span class="tools">
         <button data-act="share" aria-label="Share link">Share</button>
         <button data-act="save" aria-label="Save this slide as an image">Save image</button>
         <button id="pause" aria-label="Pause">Pause</button></span></div>` +
      slides.map((s, i) => `<section class="slide ${s.theme} ${s.cls}" data-i="${i}" aria-hidden="true">${s.html}</section>`).join("");
    const els = [...app.querySelectorAll(".slide")];
    const bars = [...app.querySelectorAll(".bars i")];
    const pauseBtn = app.querySelector("#pause");
    let at = -1, elapsed = 0, last = 0, paused = false;

    function show(i) {
      if (i < 0 || i >= els.length) return;
      at = i;
      elapsed = 0;
      els.forEach((el, j) => { el.classList.toggle("on", j === i); el.setAttribute("aria-hidden", j === i ? "false" : "true"); });
      bars.forEach((b, j) => { b.classList.toggle("done", j < i); b.firstChild.style.width = j < i ? "100%" : "0"; });
      const theme = getComputedStyle(els[i]);
      app.style.color = theme.color;
      document.querySelector('meta[name="theme-color"]').content = theme.backgroundColor;
      els[i].querySelectorAll("[data-count]").forEach(countUp);
      pauseBtn.hidden = i === els.length - 1;
    }
    function tick(now) {
      if (!paused && at < els.length - 1) {
        elapsed += Math.min(100, now - last);
        bars[at].firstChild.style.width = Math.min(100, (elapsed / SLIDE_MS) * 100) + "%";
        if (elapsed >= SLIDE_MS) show(at + 1);
      }
      last = now;
      requestAnimationFrame(tick);
    }
    function setPaused(v) {
      paused = v;
      pauseBtn.textContent = v ? "Play" : "Pause";
      pauseBtn.setAttribute("aria-label", v ? "Play" : "Pause");
    }

    const actions = {
      replay: () => { setPaused(false); show(0); },
      share: async () => {
        const url = shareUrl(w);
        const title = `${w.name ? w.name + "'s" : "My"} ${w.year} on Cloudflare, Wrapped`;
        if (navigator.share && matchMedia("(pointer: coarse)").matches) {
          try { await navigator.share({ title, url }); } catch {}
          return;
        }
        try { await navigator.clipboard.writeText(url); toast("Link copied"); }
        catch { prompt("Copy this link:", url); }
      },
      save: () => {
        setPaused(true);
        try {
          // Settle any number that is still counting up, so the image shows the real figure.
          els[at].querySelectorAll("[data-count]").forEach((el) => { el.textContent = compact(Number(el.dataset.count)); });
          const canvas = at === els.length - 1 ? posterImage(w) : slideImage(els[at], w);
          deliver(canvas, `wrapped-${w.year}-${at + 1}.png`);
        } catch {
          toast("Could not make the image.");
        }
      },
      delete: async () => {
        if (!confirm("Delete this Wrapped for good? The link will stop working.")) return;
        try {
          const res = await fetch("/api/wrapped/" + id, { method: "DELETE", headers: { "X-Delete-Key": ownerKey() || "" } });
          if (!res.ok) throw new Error();
          try { localStorage.removeItem("wrapped-owner:" + id); } catch {}
          location.href = "/";
        } catch {
          toast("Could not delete. Try again.");
        }
      },
    };

    app.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act) return void actions[act]?.();
      if (e.target.closest("a, button, [data-stop]")) return;
      if (at === els.length - 1 && e.target.closest(".card")) return;
      if (e.clientX < innerWidth * 0.3) show(at - 1); else show(at + 1);
    });
    document.addEventListener("keydown", (e) => {
      // Leave keys alone when a button or link has focus, so Enter and Space activate it as usual.
      if (e.target.closest?.("button, a, input")) return;
      if (e.key === "ArrowRight" || e.key === "Enter") show(at + 1);
      else if (e.key === "ArrowLeft") show(at - 1);
      else if (e.key === " ") { e.preventDefault(); setPaused(!paused); }
    });
    pauseBtn.addEventListener("click", () => setPaused(!paused));
    document.addEventListener("visibilitychange", () => { last = performance.now(); });

    const startAt = Number(params.get("slide"));
    show(Number.isInteger(startAt) && startAt > 0 && startAt < els.length ? startAt : 0);
    if (params.has("paused")) setPaused(true);
    last = performance.now();
    requestAnimationFrame(tick);
    uploadCard(w);
    // Test hook used by the screenshot script; harmless otherwise.
    window.__wrappedImage = (i) => (i === els.length - 1 ? posterImage(w) : i === -1 ? cardImage(w) : slideImage(els[i], w)).toDataURL("image/png");
  }

  function countUp(el) {
    const target = Number(el.dataset.count);
    if (!target || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t0 = performance.now(), dur = 1300;
    (function frame(now) {
      const p = Math.min(1, (now - t0) / dur);
      el.textContent = compact(target * (1 - Math.pow(1 - p, 4)));
      if (p < 1 && el.isConnected) requestAnimationFrame(frame); else el.textContent = compact(target);
    })(t0);
  }

  function toast(text) {
    const el = Object.assign(document.createElement("div"), { className: "toast", textContent: text });
    document.body.append(el);
    setTimeout(() => el.remove(), 1800);
  }

  // ---------- images ----------
  const INK = "#120e24", CREAM = "#fff3dc", LIME = "#c9ff3b", ORANGE = "#ff5a1f", VIOLET = "#5a2bff", PINK = "#ff4fa3";
  const font = (size, weight = 900) => `${weight} ${Math.round(size)}px ui-rounded, "SF Pro Rounded", -apple-system, "Segoe UI", Roboto, sans-serif`;
  function fit(x, text, maxWidth, size, weight = 900) {
    do { x.font = font(size, weight); size -= 4; } while (x.measureText(text).width > maxWidth && size > 24);
  }
  function circle(x, cx, cy, r, color) {
    x.fillStyle = color; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
  }
  function roundRect(x, px, py, w, h, r) {
    x.beginPath(); x.moveTo(px + r, py); x.arcTo(px + w, py, px + w, py + h, r); x.arcTo(px + w, py + h, px, py + h, r);
    x.arcTo(px, py + h, px, py, r); x.arcTo(px, py, px + w, py, r); x.closePath();
  }

  /** The canvas as a PNG, made without waiting, so sharing still counts as part of the tap that asked for it. */
  function pngBlob(canvas) {
    const bin = atob(canvas.toDataURL("image/png").split(",")[1]);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return new Blob([buf], { type: "image/png" });
  }

  /**
   * Gets the image to the visitor the way their device actually saves pictures:
   * - iPhone and iPad: the share sheet, which has "Save Image" (to Photos).
   * - Android and desktop browsers: a normal download. Android's share sheet has no save option.
   * - In-app browsers that ignore downloads, or a share that fails: show the image to press and hold.
   */
  let sharing = false;
  function deliver(canvas, filename) {
    const blob = pngBlob(canvas);
    const ua = navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (ios) {
      const file = new File([blob], filename, { type: "image/png" });
      if (!navigator.canShare?.({ files: [file] })) return preview(blob);
      if (sharing) return;
      sharing = true;
      navigator.share({ files: [file] })
        .catch((err) => { if (err?.name !== "AbortError") preview(blob); })
        .finally(() => { sharing = false; });
      return;
    }
    // Android apps that open links in their own embedded browser ("wv") drop downloads without saying so.
    if (/\bwv\b/.test(ua)) return preview(blob);
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("Image downloaded");
  }

  /** Shows the image full screen so it can be saved with a press and hold, which works where downloads do not. */
  function preview(blob) {
    document.querySelector(".saver")?.remove();
    const url = URL.createObjectURL(blob);
    const el = Object.assign(document.createElement("div"), { className: "saver" });
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Save image");
    el.innerHTML = `<img alt="Your Wrapped image"><p>Press and hold the image, then choose Save.</p><button class="btn light">Done</button>`;
    el.querySelector("img").src = url;
    el.querySelector("button").addEventListener("click", () => { el.remove(); URL.revokeObjectURL(url); });
    document.body.append(el);
    el.querySelector("button").focus();
  }

  /** Coloured text runs from an element: [{ text, color }], with "\n" for <br>. */
  function runs(el) {
    const out = [];
    (function walk(node) {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) out.push({ text: child.textContent.replace(/\s+/g, " "), color: getComputedStyle(node).color });
        else if (child.nodeName === "BR") out.push({ text: "\n" });
        else if (child.nodeType === 1) walk(child);
      }
    })(el);
    return out;
  }
  /** Lays out coloured runs with word wrap. Returns the height used; draws only when `draw` is set. */
  function paragraph(x, segs, px, py, maxWidth, size, weight, lineHeight, draw) {
    x.font = font(size, weight);
    x.textBaseline = "alphabetic";
    let cx = px, lines = 1;
    const space = x.measureText(" ").width;
    for (const seg of segs) {
      if (seg.text === "\n") { cx = px; lines++; continue; }
      const lead = /^\s/.test(seg.text), words = seg.text.trim().split(" ").filter(Boolean);
      words.forEach((word, i) => {
        const wWidth = x.measureText(word).width;
        const gap = cx > px && (i > 0 || lead) ? space : 0;
        if (cx + gap + wWidth > px + maxWidth && cx > px) { cx = px; lines++; } else cx += gap;
        if (draw) { x.fillStyle = seg.color; x.fillText(word, cx, py + (lines - 1) * size * lineHeight + size * 0.82); }
        cx += wWidth;
      });
      if (/\s$/.test(seg.text) && !words.length && cx > px) cx += space;
    }
    return lines * size * lineHeight;
  }
  function widestWord(x, segs, size) {
    x.font = font(size, 900);
    return Math.max(0, ...segs.flatMap((s) => (s.text === "\n" ? [] : s.text.trim().split(" "))).map((word) => x.measureText(word).width));
  }

  /** Paints one slide as a 1080x1350 image by reading its text, colours and chart shapes from the page. */
  function slideImage(el, w) {
    const W = 1080, H = 1350, PAD = 80, inner = W - PAD * 2;
    const c = Object.assign(document.createElement("canvas"), { width: W, height: H });
    const x = c.getContext("2d");
    const cs = getComputedStyle(el);
    const fg = cs.color, pop = cs.getPropertyValue("--pop").trim() || fg;
    const parts = [...el.querySelectorAll(".kicker, .big, .line, .small, .rank, .grid, .spark, .week, .ring")];

    function paint(k, top, draw) {
      let y = top;
      for (const part of parts) {
        const cl = part.classList;
        if (cl.contains("kicker")) {
          if (draw) { x.fillStyle = fg; x.font = font(30 * k, 800); x.fillText(part.textContent.toUpperCase(), PAD, y + 30 * k); }
          y += 62 * k;
        } else if (cl.contains("big")) {
          const segs = runs(part);
          let size = (cl.contains("word") ? 132 : cl.contains("mid") ? 150 : 250) * k;
          while (size > 56 && (widestWord(x, segs, size) > inner || paragraph(x, segs, PAD, y, inner, size, 900, 0.95, false) > size * 0.95 * 3.1)) size -= 6;
          y += paragraph(x, segs, PAD, y, inner, size, 900, 0.95, draw) + 26 * k;
        } else if (cl.contains("line")) {
          y += paragraph(x, runs(part), PAD, y, inner, 44 * k, 700, 1.22, draw) + 22 * k;
        } else if (cl.contains("small")) {
          if (draw) x.globalAlpha = 0.85;
          y += paragraph(x, runs(part), PAD, y, inner, 30 * k, 650, 1.3, draw) + 20 * k;
          x.globalAlpha = 1;
        } else if (cl.contains("rank")) {
          y += 10 * k;
          [...part.children].forEach((li, i) => {
            const size = (i === 0 ? 56 : 44) * k, rowH = size + 40 * k;
            if (draw) {
              const value = li.querySelector(".v").textContent;
              x.font = font(size, 800);
              const vw = x.measureText(value).width;
              x.fillStyle = fg; x.globalAlpha = 0.6; x.fillText(li.querySelector(".n").textContent, PAD, y + size); x.globalAlpha = 1;
              let name = li.querySelector(".name").textContent;
              const room = inner - 70 * k - vw - 30 * k;
              while (x.measureText(name).width > room && name.length > 4) name = name.slice(0, -2).trimEnd() + "…";
              x.fillText(name, PAD + 70 * k, y + size);
              x.fillText(value, W - PAD - vw, y + size);
              x.fillStyle = pop;
              roundRect(x, PAD, y + size + 14 * k, Math.max(8, (inner * parseFloat(li.style.getPropertyValue("--w") || "0")) / 100), 8 * k, 4 * k); x.fill();
            }
            y += rowH;
          });
          y += 10 * k;
        } else if (cl.contains("grid")) {
          const tiles = [...part.children];
          const cols = tiles.length > 6 ? 3 : 2, gap = 18 * k, tw = (inner - gap * (cols - 1)) / cols, th = (cols === 3 ? 150 : 176) * k;
          tiles.forEach((tileEl, i) => {
            const tx = PAD + (i % cols) * (tw + gap), ty = y + Math.floor(i / cols) * (th + gap);
            if (!draw) return;
            const ts = getComputedStyle(tileEl);
            roundRect(x, tx, ty, tw, th, 26 * k);
            if (tileEl.classList.contains("fill")) { x.fillStyle = ts.backgroundColor; x.fill(); }
            else { x.strokeStyle = ts.borderTopColor; x.lineWidth = 4 * k; x.stroke(); }
            const value = tileEl.querySelector("b").textContent;
            x.fillStyle = ts.color;
            fit(x, value, tw - 44 * k, (cols === 3 ? 60 : 72) * k);
            x.fillText(value, tx + 22 * k, ty + (cols === 3 ? 68 : 80) * k);
            const label = [{ text: tileEl.querySelector("span").textContent, color: ts.color }];
            let ls = 25 * k;
            while (ls > 15 && paragraph(x, label, 0, 0, tw - 44 * k, ls, 750, 1.15, false) > th - (cols === 3 ? 84 : 98) * k) ls -= 1;
            paragraph(x, label, tx + 22 * k, ty + (cols === 3 ? 76 : 90) * k, tw - 44 * k, ls, 750, 1.15, true);
          });
          y += Math.ceil(tiles.length / cols) * (th + gap) + 6 * k;
        } else if (cl.contains("spark")) {
          const ch = 300 * k;
          if (draw) {
            x.save(); x.translate(PAD, y); x.scale(inner / 600, ch / 200);
            x.fillStyle = pop; x.fill(new Path2D(part.querySelector("path").getAttribute("d"))); x.restore();
            const axis = part.parentElement.querySelectorAll(".axis span");
            x.fillStyle = fg; x.font = font(24 * k, 800);
            if (axis[0]) x.fillText(axis[0].textContent.toUpperCase(), PAD, y + ch + 36 * k);
            if (axis[1]) { const t = axis[1].textContent.toUpperCase(); x.fillText(t, W - PAD - x.measureText(t).width, y + ch + 36 * k); }
          }
          y += ch + 64 * k;
        } else if (cl.contains("week")) {
          const ch = 330 * k, gap = 14 * k, bw = (inner - gap * 6) / 7;
          [...part.children].forEach((d, i) => {
            if (!draw) return;
            const bh = Math.max(8, (ch * parseFloat(d.querySelector("i").style.height)) / 100), bx = PAD + i * (bw + gap);
            x.fillStyle = d.classList.contains("top") ? pop : fg;
            x.globalAlpha = d.classList.contains("top") ? 1 : 0.3;
            roundRect(x, bx, y + ch - bh, bw, bh, 12 * k); x.fill(); x.globalAlpha = 1;
            x.fillStyle = fg; x.font = font(24 * k, 800);
            const t = d.textContent.trim(); x.fillText(t, bx + (bw - x.measureText(t).width) / 2, y + ch + 36 * k);
          });
          y += ch + 64 * k;
        } else if (cl.contains("ring")) {
          const r = 150 * k, cx = W / 2, cy = y + r + 20 * k, p = Number(part.dataset.percent) / 100;
          if (draw) {
            x.lineWidth = 40 * k; x.lineCap = "round";
            x.strokeStyle = fg; x.globalAlpha = 0.25; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.stroke(); x.globalAlpha = 1;
            x.strokeStyle = pop; x.beginPath(); x.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.005, p)); x.stroke();
            x.fillStyle = fg; x.font = font(84 * k);
            const t = part.dataset.percent + "%"; x.fillText(t, cx - x.measureText(t).width / 2, cy + 16 * k);
            x.font = font(26 * k, 800);
            const l = part.dataset.label.toUpperCase(); x.fillText(l, cx - x.measureText(l).width / 2, cy + 58 * k);
          }
          y += r * 2 + 70 * k;
        }
      }
      return y - top;
    }

    x.fillStyle = cs.backgroundColor; x.fillRect(0, 0, W, H);
    circle(x, W + 60, -60, 300, cs.getPropertyValue("--blob1").trim() || fg);
    circle(x, -40, H + 40, 150, cs.getPropertyValue("--blob2").trim() || fg);
    const TOP = 190, BOTTOM = H - 130, room = BOTTOM - TOP;
    const natural = paint(1, 0, false);
    const k = natural > room ? Math.max(0.5, room / natural) : 1;
    const used = k === 1 ? natural : paint(k, 0, false);
    paint(k, TOP + Math.max(0, (room - used) / 2), true);
    x.fillStyle = fg; x.font = font(26, 800);
    x.fillText(`UNOFFICIAL WRAPPED FOR CLOUDFLARE · ${w.year}`, PAD, 110);
    x.globalAlpha = 0.85; x.font = font(28, 750);
    x.fillText(location.host, PAD, H - 62); x.globalAlpha = 1;
    return c;
  }

  /** The tall summary poster for the last slide. */
  function posterImage(w) {
    const W = 1080, H = 1350;
    const c = Object.assign(document.createElement("canvas"), { width: W, height: H });
    const x = c.getContext("2d");
    x.fillStyle = INK; x.fillRect(0, 0, W, H);
    circle(x, W + 40, -20, 380, VIOLET);
    circle(x, W - 20, H + 60, 200, ORANGE);
    x.fillStyle = CREAM; x.font = font(30, 800);
    x.fillText(`UNOFFICIAL WRAPPED FOR CLOUDFLARE · ${w.year}`, 80, 120);
    const title = `${w.name ? w.name + "'s" : "My"} ${w.year}`;
    fit(x, title, W - 160, 104); x.fillText(title, 80, 250);
    x.fillStyle = LIME; x.font = font(104); x.fillText("at the edge", 80, 360);
    const stats = summaryStats(w).slice(0, 6);
    const colW = (W - 160) / 2;
    stats.forEach(([value, label], i) => {
      const cx = 80 + (i % 2) * colW, cy = 470 + Math.floor(i / 2) * 170;
      x.fillStyle = LIME; x.fillRect(cx, cy, colW - 40, 6);
      x.fillStyle = CREAM; fit(x, value, colW - 40, 84); x.fillText(value, cx, cy + 92);
      x.globalAlpha = 0.8; x.font = font(26, 750); x.fillText(label.toUpperCase(), cx, cy + 132); x.globalAlpha = 1;
    });
    // The verdict sits in a fixed band above the footer so the two can never collide.
    x.fillStyle = CREAM; x.font = font(34, 750); x.fillText("VERDICT", 80, 1060);
    x.fillStyle = PINK; fit(x, w.persona.title, W - 160, 96); x.fillText(w.persona.title, 80, 1160);
    x.fillStyle = CREAM; x.globalAlpha = 0.85; x.font = font(30, 750);
    x.fillText(location.host, 80, H - 70); x.globalAlpha = 1;
    return c;
  }

  /** The wide 1200x630 card that link previews show. */
  function cardImage(w) {
    const W = 1200, H = 630;
    const c = Object.assign(document.createElement("canvas"), { width: W, height: H });
    const x = c.getContext("2d");
    x.fillStyle = INK; x.fillRect(0, 0, W, H);
    circle(x, W + 30, -40, 300, VIOLET);
    circle(x, W - 60, H + 90, 190, ORANGE);
    circle(x, -50, H + 60, 130, PINK);
    x.fillStyle = CREAM; x.font = font(24, 800);
    x.fillText(`UNOFFICIAL WRAPPED FOR CLOUDFLARE · ${w.year}`, 64, 82);
    const title = `${w.name ? w.name + "'s" : "My"} ${w.year} `;
    fit(x, title + "at the edge", W - 128 - 220, 84);
    x.fillText(title, 64, 178);
    x.fillStyle = LIME; x.fillText("at the edge", 64 + x.measureText(title).width, 178);
    const stats = summaryStats(w).slice(0, 4);
    const colW = (W - 128 - 3 * 28) / 4;
    stats.forEach(([value, label], i) => {
      const cx = 64 + i * (colW + 28);
      x.fillStyle = LIME; x.fillRect(cx, 248, colW, 6);
      x.fillStyle = CREAM; fit(x, value, colW, 76); x.fillText(value, cx, 336);
      x.globalAlpha = 0.8; x.font = font(22, 750); x.fillText(label.toUpperCase(), cx, 372); x.globalAlpha = 1;
    });
    x.fillStyle = CREAM; x.font = font(26, 750); x.fillText("VERDICT", 64, 462);
    x.fillStyle = PINK; fit(x, w.persona.title, W - 128 - 260, 84); x.fillText(w.persona.title, 64, 544);
    return c;
  }

  /** The creator's browser draws the link-preview card once and stores it next to their Wrapped. */
  function uploadCard(w) {
    const key = ownerKey();
    const done = "wrapped-card:" + id;
    try { if (!key || localStorage.getItem(done)) return; } catch { return; }
    cardImage(w).toBlob(async (blob) => {
      if (!blob) return;
      try {
        const res = await fetch(`/api/wrapped/${id}/card`, { method: "PUT", headers: { "Content-Type": "image/png", "X-Delete-Key": key }, body: blob });
        if (res.ok) localStorage.setItem(done, "1");
      } catch {}
    }, "image/png");
  }
})();
