# Wrapped for Cloudflare (unofficial)

A year-in-review for your Cloudflare account, told as a tap-through story that roasts you a little:
total requests, busiest day, top sites and Workers, where your visitors were, and a verdict on what
kind of builder you are.

This is a fan project. It is not made by or affiliated with Cloudflare.

## How it works

1. Pick a tone: **Roast**, **Good vibes**, or **Normie** (just the numbers).
2. Press **Log in with Cloudflare** and approve read-only access on Cloudflare's own consent page.
   (Or create a read-only API token and paste it in. The site links you to the dashboard with the
   permissions already filled in.)
3. A Cloudflare Worker reads your stats once, saves the finished summary under a random link, and
   sends you there. Every slide can be saved as an image, and the link gets its own preview card.

It covers sites and traffic, crawlers and shady IPs, cache, countries, Workers, domains registered
or transferred to Cloudflare Registrar, and counts of Pages, KV, D1, R2, Durable Objects, Queues,
Tunnels, Access apps, Turnstile, AI Gateway, Stream and Images. Slides only appear for what you use.

## What happens to your access and data

- Access is read-only, so even this code could not change anything in your account.
- With "Log in with Cloudflare", the Worker revokes its access token as soon as your numbers are
  read (see `oauthCallback` in [`src/index.ts`](src/index.ts)). There is no client secret and no
  refresh token.
- A pasted API token is only ever held in memory for the few seconds one request takes. Delete it
  in your Cloudflare dashboard afterwards.
- Neither kind of token is written to storage or logged. [`src/collect.ts`](src/collect.ts) is the
  only code that calls Cloudflare with it.
- What gets stored is the `Wrapped` object defined at the top of [`src/build.ts`](src/build.ts):
  totals, a requests-per-day series, top-5 lists, and counts. With "hide names" on (the default),
  site and Worker names are replaced with "Site 1" / "Worker 1" before anything is saved. Registrar
  domain names are never stored, only counts and dates.
- The link-preview card is drawn in your own browser from that same summary and stored next to it.
- No tracking cookies and no accounts. (One short-lived cookie carries the login handshake.)
- Visitor counting is anonymous. The home page uses Cloudflare Web Analytics, which is cookie-free.
  Story pages block it (see the Content-Security-Policy in [`src/index.ts`](src/index.ts)), so
  the link to a Wrapped is never reported anywhere. The Worker also keeps plain counters of how
  many Wrappeds were made, viewed and deleted, labelled only with the tone and login method (see
  `count` in [`src/index.ts`](src/index.ts)): no ids, names or IP addresses.
- Request logging is turned off in [`wrangler.jsonc`](wrangler.jsonc). The visitor IP is used only
  as a rate-limit key by Cloudflare's rate limiter and is not stored by this app.
- A stored Wrapped can be deleted by its creator at any time (the delete key lives in their
  browser), and expires on its own after 400 days.

## Limits worth knowing

- Cloudflare keeps a limited history of traffic depending on your plan, and about three months of
  Workers analytics. The story says which dates it actually covers.
- Up to 50 zones and 2 accounts are counted per token.

## Development

```sh
npm install
npm run dev        # local server; /w/demo shows a made-up account
npm test
npm run typecheck
npm run stats      # anonymous counts for the last 30 days (needs the cf CLI, logged in)
```

Deployed to Cloudflare Workers (static assets + KV) from this repository.

### Setting up "Log in with Cloudflare"

Create an OAuth client in the Cloudflare dashboard (Manage Account > OAuth clients):

- Grant type `authorization_code`, response type `code`, token authentication method `none` (PKCE)
- Redirect URLs: `https://<your-domain>/oauth/callback` (and `http://localhost:8931/oauth/callback` for local dev)
- Scopes: the list in `OAUTH_SCOPES` in [`src/index.ts`](src/index.ts). The first five are needed;
  the rest can be marked optional.

Put the client id in `vars.OAUTH_CLIENT_ID` in `wrangler.jsonc` (it is public, not a secret). A new
client is private to your own account until you make it public in the dashboard.
