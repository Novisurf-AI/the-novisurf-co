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

Everything runs 100% client-side as static HTML (no servers, Workers, or Vercel Functions).

### 1. Create an Ably App and Two API Keys

1. Sign in at [ably.com](https://ably.com) and create a new app (e.g. `novisurf-live-captions`).
2. In the app dashboard, open **Settings → Channel Rules**, add a rule for namespace **`captions`**, and enable:
   - **Persisted history** (or **Rewind**) so late-joining viewers receive recent lines (`rewind=50`).
   - **Channel occupancy** so the presenter sees live viewer counts without presence overhead.
3. Open **API Keys** and create **two keys**:
   - **Presenter key (publish + subscribe)**:
     - Capabilities: `publish`, `subscribe`, `channel-metadata` on resource `captions:*`.
     - **Where to paste**: Open `https://novisurf.tech/live` and paste it into **Setup → Ably publish key** (stored in `sessionStorage` only for that browser tab; never committed to git).
   - **Viewer key (subscribe-only)**:
     - Capabilities: `subscribe` **only** on resource `captions:*` (no publish, no presence, no history admin).
     - **Where to paste**: Replace `REPLACE_WITH_ABLY_SUBSCRIBE_ONLY_KEY` in `ABLY_SUBSCRIBE_KEY` at the top of the `<script>` in `public/live-view.html`, commit, and deploy.

### 2. Create a Google Cloud Translation v2 API Key

1. In [Google Cloud Console](https://console.cloud.google.com), enable the **Cloud Translation API** (`translate.googleapis.com`).
2. Go to **APIs & Services → Credentials → Create Credentials → API key**.
3. Edit the key and configure restrictions:
   - **Application restrictions**: **Websites** (HTTP referrers) → add `https://novisurf.tech/*` (and `http://localhost:3000/*` if testing locally).
   - **API restrictions**: Restrict key → **Cloud Translation API**.
4. **Where to paste**: Open `https://novisurf.tech/live` and paste it into **Setup → Google Translate v2 API key** (stored in `sessionStorage` only).

### 3. Presenter Checklist (`/live`)

1. Paste **Deepgram API key** (for Nova-3; or switch engine to Chrome Web Speech fallback), **Ably publish key**, and **Google Translate v2 API key**.
2. Confirm or edit the **Room code** (channel `captions:CODE`) and click **Full-screen QR** on the projector so the audience can scan `https://novisurf.tech/live/view?room=CODE`.
3. Toggle **Broadcast: On** and press **Start**.

### 4. Load Test (50 Headless Viewers)

```bash
# Simulated local test (no Ably key needed — spins up an in-process pub/sub relay):
node scripts/test-50-viewers.mjs

# Live Ably test against a real room (requires an Ably publish+subscribe key):
ABLY_PUB_KEY="app.key:secret" ABLY_SUB_KEY="app.subkey:secret" ROOM="TEST-50" node scripts/test-50-viewers.mjs
```
