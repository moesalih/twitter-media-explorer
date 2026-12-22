# Implementation Plan

Twitter Media Explorer. Build, review, and test each step before starting the next.

Data source: SocialData.tools (`SOCIALDATA_API_KEY`). Keep API usage low: cache tweets, retweeter lists, and profile media.

## Notes

- All data loading on the page is client-side, using TanStack React Query.
- If we need KV storage or another service, use a Cloudflare binding.
- Keep all SocialData.tools client code in 1 file, so a future provider swap stays simple.

## 1. SocialData client

- [x] Add `.env.example` with `SOCIALDATA_API_KEY`.
- [x] Add a server-only SocialData client (tweet lookup, retweeters, user tweets) in 1 file.
- [x] Keep the API key on the server.
- [x] Review: client code and env handling.
- [x] Test: fetch one known tweet by ID from a local API route.

## 2. App shell

- [x] Remove the starter page and component demo.
- [x] Add a mobile-first home page with a tweet URL input and search button.
- [x] Add TanStack React Query and a client provider for page data loading.
- [x] Review: page layout on desktop and a phone-sized viewport.
- [x] Test: the input and button render and accept text.

## 3. Tweet input and validation

- [x] Parse `twitter.com` and `x.com` post URLs and extract the tweet ID.
- [x] Confirm the tweet exists before searching.
- [x] Show a clear error for an invalid URL, missing tweet, or API failure.
- [x] Review: URL parsing and error messages.
- [x] Test: valid URL, invalid URL, and a tweet that does not exist.

## 4. Retweet discovery

- [x] Fetch users who retweeted the target tweet.
- [x] Store that list temporarily on the backend for sampling. Use a Cloudflare KV binding if persistent storage is needed.
- [x] Handle tweets with no retweeters.
- [x] Review: pagination and cache of the retweeter list.
- [x] Test: a tweet with retweets returns a stored list; a tweet with none shows an empty state.

## 5. Profile sampling and media retrieval

- [x] Randomly select 5–10 profiles from the stored retweeter list.
- [x] For each profile, fetch recent tweets (about 50–100 posts).
- [x] Keep tweets with images or videos. Prefer videos. Return up to 9 media items.
- [x] Skip private, suspended, or deleted accounts and continue with others.
- [x] Cache profile media so the same profile is not fetched again.
- [x] Review: sampling, media filtering, and API call count.
- [x] Test: one search returns sampled profiles with media; a private account does not break the batch.

## 6. Feed cards

- [x] Render each profile as a card: avatar, username, followers, following, tweet count.
- [x] Avatar and username open the X.com profile in a new tab.
- [x] Show up to 9 media items in a 3×3 grid. Videos autoplay muted. Images stay static.
- [x] Show skeleton loaders while profiles and media load.
- [x] Review: card layout on desktop and mobile.
- [x] Test: a successful search shows cards, stats, and media grids.

## 7. Infinite scroll

- [ ] As the user scrolls, load 5–10 new profiles from the remaining retweeter list.
- [ ] Stop when every sampled retweeter has been shown.
- [ ] Review: loading state at the bottom of the feed.
- [ ] Test: scroll loads more unique profiles without duplicating cards.

## 8. Media viewer and View More

- [ ] Clicking a media item opens a full-screen viewer.
- [ ] Videos get playback controls. Photos get zoom and pan.
- [ ] Show likes, retweets, and posted date.
- [ ] “View More” opens that profile’s full media timeline.
- [ ] Review: viewer open, close, and metadata.
- [ ] Test: open a photo, open a video, and open View More for one profile.

## 9. Recursive search

- [ ] Clicking a retweeter card starts a new search from that user’s most recent tweet, or from a chosen media post.
- [ ] Reuse the same backend search flow.
- [ ] Clear the feed and show the new retweeters and media.
- [ ] Review: search reset and reused API flow.
- [ ] Test: start from the original URL, then start a new search from a retweeter card.

## 10. Deduplication

- [ ] Store displayed media IDs in `localStorage`.
- [ ] Skip media that was already shown.
- [ ] Reset the cache when a new search starts.
- [ ] Review: storage keys and reset behavior.
- [ ] Test: the same media does not reappear during a search, and a new search can show it again.

## 11. Mobile, performance, and errors

- [ ] Make the feed and viewer mobile-first and responsive.
- [ ] Add a mobile viewer: bottom sheet or carousel, with swipe navigation.
- [ ] Support touch zoom and swipe.
- [ ] Lazy-load images and videos. Pause video autoplay when off-screen.
- [ ] Show clear messages for invalid tweets, API errors, and empty results.
- [ ] Review: phone-sized layout and error states.
- [ ] Test: search, scroll, open media, swipe, and recover from an error on mobile.

## 12. Docs, tests, and deploy

- [ ] Update the README with setup steps and API configuration.
- [ ] Add optional tests for URL parsing, media filtering, or deduplication.
- [ ] Deploy the app publicly.
- [ ] Review: README is enough to run the app locally.
- [ ] Test: the hosted app can search, scroll, view media, and start a recursive search.
