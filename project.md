# Take-Home Assessment

## Project: Twitter Media Explorer

## Objective

Build a web application that allows users to explore media shared by people who retweeted a specific post on Twitter (X).

The goal is to demonstrate your ability to integrate third-party APIs, manage asynchronous data, and build a smooth, mobile-friendly media experience.

## Requirements

### Core Functionality

1. **Tweet Input & Validation**
   - User enters a Twitter post URL in the main search input.
   - Validate the URL, extract the tweet ID, and confirm the post exists before searching.

2. **Retweet Discovery**
   - Fetch the list of users who retweeted the target tweet.
   - Store this list temporarily on the backend for sampling.

3. **Profile Sampling & Media Retrieval**
   - Randomly select 5–10 profiles from the retweeter list.
   - For each selected profile:
     - Fetch recent tweets (≈ last 50–100 posts).
     - Filter for tweets containing media (images or videos) with videos having highest priority.
     - Display up to 9 media items in a 3×3 grid.

4. **Feed Display**
   - Each profile appears as a card containing:
     - Profile avatar (clickable; opens X.com profile in a new tab)
     - Username (linked to their profile)
     - Basic stats (followers, following, tweet count)
     - 3×3 grid of media posts (videos auto-play muted; images static)
     - “View More” button → shows that profile’s full media timeline
   - Support infinite scroll: as the user scrolls, load 5–10 new profiles at a time.

5. **Media Interaction**
   - Clicking any media item opens a full-screen viewer:
     - Videos: playback controls enabled.
     - Photos: zoom / pan enabled.
   - Display basic metadata (likes, retweets, posted date).

6. **Recursive Search from Retweeter**
   - Clicking a retweeter’s card starts a new search from that user’s most recent tweet or a chosen media post.
   - Reuses the same backend logic as the initial tweet analysis flow.
   - Each new search clears the feed and displays the new set of retweeters and media.

7. **Deduplication (System)**
   - Use localStorage to track and avoid showing duplicate media items:
     - Store media IDs for displayed content.
     - Skip previously shown media in future loads.
   - Reset the cache when a new search is started.

8. **Mobile Experience**
   - App must be mobile-first and responsive.
   - Implement a dedicated mobile-friendly component (e.g., bottom sheet viewer or carousel navigation).
   - Ensure smooth scrolling, touch gestures for zoom and swipe navigation.

### Guardrails & Constraints

- **Recommended Stack ( Not Mandatory )**
  - Frontend: Next.js (React + TypeScript)
  - Backend: Node.js / Next API routes ( TypeScript )
  - Data API: twitterapi.io, key provided by us
  - UPDATE: twitterapi.io is discontinued now. use SocialData.tools instead.
- **Performance & UX**
  - Lazy-load images and videos.
  - Pause video autoplay when off-screen.
  - Show skeleton loaders for profiles and media.
- **Error Handling**
  - Graceful fallbacks for private / suspended / deleted accounts.
  - Clear messaging for invalid tweets or API errors.
- **Data source:**
  - Use twitterapi.io for all Twitter/X data. We provide the API key, so you do not need an X developer account and there is no OAuth flow to set up.
  - Do not build against the official X API. X removed its free tier in February 2026 and now bills roughly $5 per 1,000 posts read, which would cost hundreds of dollars over the course of this exercise.
  - Budget your calls. Every profile you sample costs reads, so avoid re-fetching data you already hold and cache where it makes sense. How economically you use the API is part of what we look at.

## Deliverables

1. **Working Web Application**
   - Publicly hosted and fully functional.
   - Allows tweet search, retweeter exploration, infinite scroll, and media viewing.
   - Supports recursive search and localStorage deduplication.

2. **Video Walkthrough ( 10–15 min )**
   - Demonstrate:
     - Entering a tweet URL
     - Viewing retweeter profiles and media grids
     - Starting a new search from a retweeter’s card
     - Infinite scroll and mobile interaction
     - Opening profiles in X.com

3. **GitHub Repository**
   - Public repo with:
     - Clean, modular frontend + backend code
     - README with setup steps and API configuration
     - .env.example for credentials
     - Optional basic tests for API logic or deduplication

## Evaluation Criteria

| Area                    | 4 – Exceptional                             | 3 – Strong               | 2 – Adequate          | 1 – Gaps        |
| ----------------------- | ------------------------------------------- | ------------------------ | --------------------- | --------------- |
| Product Polish (Mobile) | Smooth, intuitive, responsive               | Good mobile layout       | Works but rough       | Poor UX         |
| API Integration Quality | Reliable data handling and pagination       | Mostly reliable          | Basic happy path      | Frequent errors |
| Deduplication Logic     | Effective localStorage tracking and refresh | Mostly works             | Occasional duplicates | Not implemented |
| Code Quality            | Modular, typed, secure, clear               | Clean, minor duplication | Understandable        | Unstructured    |
| System Design           | Scalable, logical data flow                 | Reasonable               | Basic                 | Tightly coupled |

## Deliverable Deadline

Submit within 7 business days of receiving this prompt.

If you need more time, just let us know.

## Notes on AI Use

If you use AI-assisted tools (e.g., ChatGPT, Claude Code, Cursor), please note where they helped.

We value effective tool use and clear understanding.
