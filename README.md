# Twitter Media Explorer

Paste an X/Twitter post link and explore media from the people who
retweeted it. Each retweeter you sample is a profile card (avatar, stats,
3×3 media grid); clicking a card starts a fresh search from that person's
latest post, and scrolling loads more sampled retweeters until the pool is
exhausted.

## How it works

1. You paste a post URL (`x.com`/`twitter.com`, also `www.`/`mobile.`
   hosts and schemeless pastes). The URL is parsed in the browser, then the
   tweet's existence is confirmed on the server.
2. The server fetches everyone who retweeted the post and stores the list
   (24h TTL) so sampling never re-pays for a list it already has.
3. Retweeters are shuffled and sampled in batches. For each candidate, the
   server reads their recent posts (up to ~3 pages), keeps image/video
   media — videos first, at most 9 per profile — and caches the result
   (including "private" / "no media" skips, so a bad profile is only paid
   for once).
4. The client renders profile cards with skeleton loaders, infinite scroll,
   a full-screen media viewer (video controls; photo zoom/pan; swipe and
   pinch gestures on touch devices), and a "View More" full media timeline
   per profile.
5. Media already shown in a search is remembered in `localStorage` and
   filtered out of later batches; starting a new search resets it.

All page data loads client-side via TanStack React Query against the
Next.js API routes in `src/app/api/`. All SocialData.tools calls go through
the single server-only client in
[`src/lib/server/socialdata.ts`](src/lib/server/socialdata.ts), so swapping
providers later means touching one file.

## Stack

- Next.js (App Router) + React + TypeScript
- TanStack React Query for client-side data loading
- Tailwind CSS + shadcn/ui components
- Data: [SocialData.tools](https://socialdata.tools) API (server-side only)
- Hosting/storage: Cloudflare Workers via OpenNext, with a KV namespace
  (`RETWEETERS_KV`) caching retweeter lists and profile media for 24h.
  When no KV binding is available (e.g. plain local dev), the stores fall
  back to in-process memory with the same TTL.

## Getting started

Prerequisites: Node.js 22+, [pnpm](https://pnpm.js.org/), and a
SocialData.tools API key.

```bash
pnpm install
cp .env.example .env.local   # then set SOCIALDATA_API_KEY in .env.local
pnpm dev                     # http://localhost:3000
```

### API configuration

- Get a key from
  [socialdata.tools/app/api-keys](https://socialdata.tools/app/api-keys)
  and put it in `.env.local` as `SOCIALDATA_API_KEY=...` (see
  `.env.example`).
- The key is read **only on the server**, in
  `src/lib/server/socialdata.ts`. Never rename it to a `NEXT_PUBLIC_*`
  variable and never import that module from client code — the
  `server-only` import makes a client import a build error.
- Without a key, every search fails with a clear "SOCIALDATA_API_KEY is
  not set" server error; the page itself still renders.

Spending notes (the client is built to budget calls): retweeter lists and
per-profile media (including skips) are cached for 24h in KV, profile
paging stops as soon as 9 media items are found, and protected profiles
are skipped without an API call.

## Scripts

| Command        | What it does                                             |
| :------------- | :------------------------------------------------------- |
| `pnpm dev`     | Dev server at http://localhost:3000                      |
| `pnpm test`    | Unit tests (URL parsing, media filtering, deduplication) |
| `pnpm fmt`     | Format the codebase                                      |
| `pnpm build`   | Production Next.js build                                 |
| `pnpm preview` | Build and preview the Cloudflare Worker locally          |
| `pnpm deploy`  | Build and deploy to Cloudflare Workers                   |

Tests use Node's built-in test runner — no extra framework. They cover
tweet URL parsing (`src/lib/tweet-url.test.ts`), latest original-post
selection (`src/lib/latest-original-tweet.test.ts`), media extraction and
sampling helpers (`src/lib/server/media-extraction.test.ts`),
`localStorage` deduplication (`src/lib/seen-media.test.ts`), and the
media-viewer gesture math (`src/lib/media-gestures.test.ts`).

## Deploying

The app deploys to Cloudflare Workers through OpenNext (`pnpm deploy`,
or point Cloudflare's Git integration at this repo). Two pieces of
configuration must exist in the Cloudflare project:

1. **KV binding** `RETWEETERS_KV` — already declared in
   [`wrangler.jsonc`](wrangler.jsonc); if you create a fresh namespace,
   update the `id` there (and run `pnpm cf-typegen` to refresh types).
2. **Secret** `SOCIALDATA_API_KEY` — set it in the Cloudflare dashboard
   (Workers → Settings → Variables), or from the CLI:

   ```bash
   pnpm exec wrangler secret put SOCIALDATA_API_KEY
   ```

After deploying, smoke-test the hosted app end to end: run a search, scroll
to load more profiles, open a photo and a video, swipe between media on a
phone-sized viewport, and start a recursive search from a retweeter card.
