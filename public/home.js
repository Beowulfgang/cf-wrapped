(() => {
  const $ = (id) => document.getElementById(id);
  const error = $("error");
  const go = $("go");
  const form = $("form");

  // Pre-filled, read-only token link. Cloudflare silently drops any key it doesn't recognise.
  const keys = ["zone", "analytics", "account_analytics", "workers_scripts", "workers_kv_storage", "workers_r2", "d1", "page", "queues", "stream", "images"]
    .map((key) => ({ key, type: "read" }));
  $("tokenLink").href =
    "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=" + encodeURIComponent(JSON.stringify(keys)) +
    "&accountId=*&zoneId=all&name=" + encodeURIComponent("Wrapped (read-only, delete after use)");

  const messages = {
    denied: "You said no on Cloudflare's page, which is fair. Nothing was read.",
    login_failed: "The login with Cloudflare didn't complete. Try again.",
    login_off: "Logging in with Cloudflare isn't set up here yet. Use a read-only token instead.",
    rejected: "Cloudflare wouldn't let us read that account. Try again, or use a read-only token.",
    empty: "That worked, but there are no sites or Workers to see in the account you picked.",
    slow_down: "Too many tries. Wait a minute and go again.",
    full: "We have made as many Wrappeds as we can store today. Come back tomorrow.",
    unreachable: "Could not read your Cloudflare account. Try again in a minute.",
  };
  const code = new URLSearchParams(location.search).get("error");
  if (code) {
    show(messages[code] || "Something went wrong. Try again in a minute.");
    history.replaceState(null, "", location.pathname);
  }

  // Show the login button only when the site has an OAuth client configured.
  fetch("/api/config")
    .then((r) => r.json())
    .then((c) => { if (c.login) $("loginBox").hidden = false; else $("tokenBox").open = true; })
    .catch(() => { $("tokenBox").open = true; });

  $("login").addEventListener("click", (event) => {
    event.preventDefault();
    const q = new URLSearchParams();
    if ($("name").value.trim()) q.set("name", $("name").value.trim());
    if (!$("hide").checked) q.set("show", "1");
    q.set("tone", tone());
    location.href = "/oauth/login" + (q.size ? "?" + q : "");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    const token = form.token.value.trim();
    if (!token) return fail("Paste your token first.");
    go.disabled = true;
    go.innerHTML = 'Reading your year<span class="loading-dots"></span>';
    try {
      const res = await fetch("/api/wrapped", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, name: $("name").value, hideNames: $("hide").checked, tone: tone() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return fail(data.error || "Something went wrong. Try again in a minute.");
      form.token.value = "";
      try { localStorage.setItem("wrapped-owner:" + data.id, data.deleteKey); } catch {}
      location.href = "/w/" + data.id;
    } catch {
      fail("Could not reach the server. Check your connection and try again.");
    }
  });
  // Coming back with the Back button should not leave the button stuck.
  addEventListener("pageshow", reset);

  function tone() {
    return document.querySelector('input[name="tone"]:checked')?.value || "roast";
  }
  function show(message) {
    error.textContent = message;
    error.hidden = false;
    error.scrollIntoView({ block: "nearest" });
  }
  function reset() {
    go.disabled = false;
    go.textContent = "Make my Wrapped";
  }
  function fail(message) {
    show(message);
    reset();
  }
})();
