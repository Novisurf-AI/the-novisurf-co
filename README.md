# the-novisurf-co

Landing page for Novisurf Co — the company behind [HeySurf](https://heysurf.dev).

Built with Next.js (App Router), [Geist](https://vercel.com/font) Sans for headings and Geist Serif for body copy.

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm run typecheck
```

- `app/page.tsx` — page content (hero, vision, team, contact, footer)
- `app/globals.css` — all styles
- `components/` — `Sidebar` (scroll-spy nav, mobile menu) and `Logo`
- `public/live.html` — presenter live captions & broadcast page (`/live`)
- `public/live-view.html` — mobile-first audience viewer page (`/live/view?room=CODE`)
- `scripts/test-50-viewers.mjs` — 50-headless-viewer load & stability test script

## Live Captions Setup (`/live` & `/live/view`)

Everything runs 100% client-side as static HTML (no servers, Workers, or Vercel Functions). All API keys are configured in **Vercel → Project Settings → Environment Variables** and encrypted at build time (`scripts/build-live-config.mjs`) into a static `public/live-config.json` (gitignored) unlocked by the host password.

### 1. Add Environment Variables in Vercel

In **Vercel → Project Settings → Environment Variables**, add:

| Variable | Required | Description |
| --- | --- | --- |
| `ABLY_SUBSCRIBE_KEY` | Yes | Subscribe-only Ably key (`subscribe` on `captions:*`) used by `/live/view` |
| `ABLY_PUBLISH_KEY` | Yes | Presenter Ably key (`publish`, `subscribe`, `channel-metadata` on `captions:*`) |
| `DEEPGRAM_API_KEY` | Yes (for Nova-3) | Deepgram API key for streaming transcription |
| `GOOGLE_TRANSLATE_KEY` | Yes (for Burmese) | Google Cloud Translation v2 key (referrer-restricted to `https://novisurf.tech/*`) |
| `HOST_PASSWORD` | Optional | Password to unlock Host Mode on `/live` (defaults to `CYSTAL26`) |

Redeploy after adding or updating variables so `npm run build` regenerates `public/live-config.json`.

### 2. Create an Ably App and Two API Keys

1. Sign in at [ably.com](https://ably.com) and create a new app (e.g. `novisurf-live-captions`).
2. In **Settings → Channel Rules**, add a rule for namespace **`captions`**, and enable:
   - **Persisted history** (or **Rewind**) so late-joining viewers receive recent lines (`rewind=50`).
   - **Channel occupancy** so the presenter sees live viewer counts without presence overhead.
3. Open **API Keys** and create **two keys**:
   - **Presenter key (`ABLY_PUBLISH_KEY`)**: `publish`, `subscribe`, `channel-metadata` on `captions:*`.
   - **Viewer key (`ABLY_SUBSCRIBE_KEY`)**: `subscribe` **only** on `captions:*`.

### 3. Create a Google Cloud Translation v2 API Key

1. In [Google Cloud Console](https://console.cloud.google.com), enable the **Cloud Translation API** (`translate.googleapis.com`).
2. Go to **APIs & Services → Credentials → Create Credentials → API key**.
3. Edit the key and set:
   - **Application restrictions**: **Websites** (HTTP referrers) → `https://novisurf.tech/*` (and `http://localhost:3000/*` for local testing).
   - **API restrictions**: Restrict key → **Cloud Translation API**.
4. Save it as `GOOGLE_TRANSLATE_KEY` in Vercel.

### 4. Hosting a Session (`/live`)

1. Open `https://novisurf.tech/live` and enter the host password (`CYSTAL26`).
2. Host Mode unlocks with your Vercel keys preloaded, showing the **Room Code** and **Audience QR Code** (`https://novisurf.tech/live/view?room=CODE`).
3. Click **Full-screen QR** for the projector, toggle **Broadcast: On**, and press **Start**.

### 5. Load Test (50 Headless Viewers)

```bash
# Simulated local test (no Ably key needed — spins up an in-process pub/sub relay):
node scripts/test-50-viewers.mjs

# Live Ably test against a real room (requires an Ably publish+subscribe key):
ABLY_PUB_KEY="app.key:secret" ABLY_SUB_KEY="app.subkey:secret" ROOM="TEST-50" node scripts/test-50-viewers.mjs
```
