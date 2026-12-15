# GHC CLUB

A lightweight, real-time, Durarara!!-inspired private group chatroom: persistent text/image/file chat, presence, WebRTC voice, a shared music queue everyone in the channel hears, and an EXP/class progression system. Original UI inspired by the anime's chatroom atmosphere — no copyrighted assets are used.

## Stack
- **Web:** React 19 + TypeScript + Vite, plain CSS (design tokens in `src/styles.css`), Glacial Indifference via CDN with sans-serif fallback.
- **Server:** Node ≥20, Fastify 5, `pg` (PostgreSQL 16), Argon2id, Zod validation, `@fastify/websocket`.
- **Voice:** WebRTC mesh (direct peer connections, Opus via browser defaults) with the WebSocket hub as signaling. Sized for a small private club; the signaling verbs (`signal` offer/answer/ice, `voice_peers`) are the seam where a SFU (LiveKit/mediasoup) would slot in for large rooms.
- **Music:** queue rows in Postgres; playback position derived from a server clock (`started_at + offset`) so all listeners stay in sync. Audio bytes are served by `GET /api/music/stream/:id` to any authenticated user — **everyone in the channel hears it, in voice or not** (owner override of the original voice-only requirement). Browsers may block sound autoplay before the user's first interaction; the UI then shows a "Tap to listen" button. **Playback is play-only — there is no pause, locally or room-wide** (the old pause endpoints return 410 and any track left room-paused from before auto-resumes in place). The YouTube embed runs with all controls, keyboard and fullscreen disabled and pointer input blocked, and auto-resumes if it ever pauses itself; the only player control is a **per-user volume/mute slider that never reaches the server** — it changes only your own browser's output (kept in localStorage), so it affects no one else and never shifts the shared server-clock position. Skipping still goes through the skip vote; staff can clear the queue. Sources: uploaded audio files, existing channel audio attachments, direct public https `.mp3/.ogg/.wav/.m4a` URLs, or **YouTube links** — played through the official YouTube IFrame embed with no player chrome (title/artist via YouTube oEmbed; duration reported by the playing client for progress/auto-advance), never by extracting/downloading audio. No DRM circumvention/scraping.

## Quick start
```powershell
Copy-Item .env.example .env   # then set CLUB_PASSCODE (server-side only!) and SESSION_SECRET
docker compose up -d postgres # Postgres on host port 5433 (5432 left free)
npm install
npm run build                 # typecheck + build both apps
npm run dev                   # API :8787, web :5173 (Vite proxies /api and /ws)
```
Open **http://localhost:5173**, register with the club passcode (given to you in person — it lives only in the server's `.env`, never in the client bundle), and you're in Class D.

Production: `npm run build`, serve `apps/web/dist` behind any static host that proxies `/api` + `/ws` to the API, run `node apps/server/dist/index.js` with `NODE_ENV=production` (server refuses to boot without `CLUB_PASSCODE` and a ≥32-char `SESSION_SECRET`). Point `UPLOAD_DIR`/`THUMB_DIR` at durable storage; `src/lib/storage.ts` is the single seam to swap local disk for S3/R2.

Deployed split (Vercel frontend + Render API): `apps/web/vercel.json` rewrites `/api/*` (and `/ws` as a fallback) to `https://ghcclub.onrender.com`. Vercel rewrites cannot carry a WebSocket upgrade on the page domain (`wss://ghcclub.vercel.app/ws` → 404), which silently killed realtime delivery — messages sent via REST saved correctly but never reached other online users. So in https production the client opens the socket **directly** at `wss://ghcclub.onrender.com/ws` (`resolveWsUrl()` in `apps/web/src/lib/api.ts`; override with the `VITE_WS_URL` build env var, or `VITE_WS_URL=same` behind a WS-capable proxy). Because the HttpOnly session cookie is scoped to the Vercel domain and won't be sent to onrender.com, the client first mints a 5-minute signed ticket from `POST /api/auth/ws-ticket` and presents it as `?ticket=…` on the socket URL (cookie auth still works same-origin/locally). While the socket is down the client also polls the latest message page every 5s as a fallback, so REST-sent messages still appear.

Optional: set `ADMIN_USERNAME` in `.env` to auto-promote that account to admin on registration (skip/clear queue, pause/resume privileges).

## How the pieces map to the spec
| Area | Implementation |
|---|---|
| Auth | Single modal, login/sign-up tabs. Flow for everyone: **login or sign-up (auto-login) → Home → pick a class → chat**. Nobody is joined to any channel by default; Home lists all five classes as cards with lock badges/EXP requirements for locked ones and live avatar stacks + counts for open ones. A Home button in the sidebar (and mobile bar) leaves the current channel back to Home. Username 3–10 alnum, case-insensitive unique, live count. Password ≥8 with letter+number (Argon2id), verify-match inline. Passcode: 7 boxes, auto-advance/backspace/paste, uppercase, **validated only on the server** against `CLUB_PASSCODE`. HttpOnly session cookie (token hashed in DB), generic login errors, rate limits. |
| Channels & progression | `class_d/c/b/a/s` seeded at 0/250/750/1500/3000 EXP (configurable in DB + `src/lib/config.ts`). Unlocks are permanent rows in `channel_memberships`. Locked channels show requirement vs. your EXP; server re-checks access on every REST + WS operation. |
| EXP | Text +2, image +5, file/audio +5, voice +5 per 10-min bucket joined +1 active (ticker in `hub.ts`, only while genuinely connected). All awards go through `awardExp()` with a unique `dedupe_key` inside a transaction — retries/replays can't double-award. Levels: `100·(n−1)^1.6`, with level-up toasts. |
| Anti-spam | Server compares normalized content (trim/collapse/case-fold) against the user's last 3 messages in the channel: a 4th consecutive identical message gets `429 "Please change your message before sending it again."` Any different message resets the run. Plus per-user rate bucket (12 msgs/10s) and global rate limits. |
| Chat | Bubble layout: your messages right-aligned in green-tinted bubbles, everyone else's left in panel bubbles; consecutive messages from one sender within 2 minutes group under one avatar/name. Initial fetch is the latest **20** via cursor pagination on `(created_at, id)`; scrolling to the top loads older pages and restores scroll position. New messages append live; auto-scroll only when near the bottom, otherwise an unread pill appears. Paste (Ctrl+V), drag-and-drop, and the attach button upload inline images (thumbnails via sharp) and file cards; lightbox and download. **Messages are permanent** — there are no edit or delete endpoints, by design. Optimistic send with retry; uploads report progress. |
| Presence & notifications | One WebSocket per client; heartbeat ping/pong; members list distinguishes active-in-channel (green) / online / offline from hub state enriched with DB levels. Join/leave/voice/music events render as toasts that **expire after exactly 5 s** and are grouped per user+kind so they don't spam. |
| Voice | Click the voice section → mic permission (with a helpful error if denied) → mesh audio to peers. Mute/deafen/disconnect in the left sidebar appear only while connected; states broadcast to the room. Device selection + mic test meter + output test in Settings (output selection gracefully notes when the browser lacks `setSinkId`). |
| Music | Search the channel's uploaded audio, upload an audio file, or queue a direct https audio URL. Now-playing shows progress from the server clock; requester/staff controls (skip/remove/clear/pause/resume). Plays for all channel users regardless of voice membership. |
| Settings/profile | Audio (devices, test meter, volumes, start-muted), appearance (compact, reduce motion, accent), notifications (sound/desktop/in-app), account, and a profile tab with class, level, EXP, message count, voice minutes, join date — plus **profile pictures**: upload (≤5 MB, PNG/JPEG/GIF/WebP, server crops to a 256px square WebP) or remove; shown everywhere initials were (chat, members, voice, sidebar stacks, home). Persisted to `user_settings` / `users.avatar_key`. |
| Responsive/perf | Desktop 3-column; ≤900px the sidebars become drawers over a chat-first layout. Lazy images, thumbnails, cursor pagination, one socket, no polling beyond a 30 s presence refresh, event-listener cleanup, `prefers-reduced-motion` respected. |

## Layout
```
apps/server/src/lib/    config (progression), db, auth, exp, hub (WS/presence/voice/music), storage, music
apps/server/src/routes/ auth, messages, files+music, ws
apps/server/migrations/ 001_init.sql (15 tables, seeded channels)
apps/web/src/lib/       api.ts (typed client), voice.ts (WebRTC mesh)
apps/web/src/components/ AuthModal, Chat, LeftSidebar, RightSidebar, SettingsModal
data/uploads, data/thumbs  (gitignored)
```

## Security notes
Argon2id hashing; session tokens SHA-256-hashed at rest, `httpOnly`/`SameSite=Lax` (Secure in production); Helmet headers; Zod input validation; parameterized SQL throughout; uploads sniffed by magic bytes (client MIME never trusted), 20 MB cap, 5 files/message; https-only public URLs for remote audio (SSRF guard); EXP/permissions/passcode decisions are server-side only; the passcode string does not appear anywhere in the web bundle (verify: search `apps/web/dist`).

## Verified (automated smoke tests, this machine)
Wrong passcode → 403; correct → 201 + session cookie; case-insensitive duplicate username → 409; login; 5 seeded channels with Class S locked at 3000; locked channel fetch → 403 server-side; 3 identical messages allowed, 4th → 429 with the friendly message, changed content allowed; image upload renders as attachment; EXP accounting (caption text +2, image +5); cursor pagination older-page fetch; two-user WebSocket realtime delivery + presence; voice join broadcast; music queue creation; **authenticated non-voice user streams audio (200)**; settings persistence; profile stats. `npm run build` (server `tsc` + web `tsc`/`vite`) passes clean.

Not machine-verifiable here: actual microphone audio between two browsers (needs real devices/permissions) — the signaling, peer lifecycle, mute/deafen sync, and stream gating above are exercised, but do a two-browser voice call after first deploy.
