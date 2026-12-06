# FixNexus AI — Show it. Say it. Sorted.

**Team VoxNexus · Build with Gemini (Hack2Skill)**

FixNexus AI is a repair assistant for everything people own, from phones and Wi-Fi routers to ACs, fridges and geysers. You point your phone at the broken device and describe the problem in Hinglish, Tamil, Marathi or any of 30 languages. **Gemini Live** listens and watches through the camera. It reads the model sticker, checks that brand's manual and your warranty, compares the brand-authorised price with a FixNexus technician at 20% less, and books a visit. When the AI can't help, a person can: there's a live agent chat, a callback at your chosen time, a written request form and a visible toll-free helpline.

Support staff work in their own console. It has live dashboards, a ticket board, callback and chat queues, technicians, inventory and a knowledge base, plus a **Gemini copilot** that answers from the ticket database. The copilot can update tickets by text or voice, but **only after the staff member re-enters their password**.

| Customer app | Support console |
|---|---|
| ![Home](docs/screenshots/02_home.jpg) | ![Overview](docs/screenshots/13_admin_overview.jpg) |
| ![Assistant](docs/screenshots/04_assistant.jpg) | ![Ticket drawer](docs/screenshots/15_admin_ticket_drawer.jpg) |
| ![Booking](docs/screenshots/05_booking.jpg) | ![Password gate](docs/screenshots/16_password.jpg) |

More screenshots are in [`docs/screenshots`](docs/screenshots).

---

## What's inside

**For customers**
- **Fix with AI:** a Gemini Live voice session with the live camera, at about 1 frame per second. It switches language automatically, you can interrupt it, and it reads model stickers. A text chat sits alongside and uses the same tools.
- **Device wallet:** every device shows a health score (0–100) with the reasons behind it, a warranty countdown, the next service date, its manuals and common faults. Add devices by hand or by **scanning the invoice** with Gemini Vision.
- **Scan a new device (guided):** a **Scan new device** button on Home opens the camera (or a photo upload, or a typed description). Gemini Vision reads the sticker and a window shows the detected product, type and variant. Nothing is saved until the customer confirms it is the exact product. Then the customer uploads the invoice to get the warranty end date, expected product life and next service. The invoice is checked for forgery and AI generation (GSTIN check digit, totals, dates, price, model match, reused files, editing or AI marks in the file, and a Gemini visual inspection). Only after a final yes is the device added to the wallet and the database. The result is a risk score, not proof: doubtful invoices go to staff review, and an unverified warranty never grants a free brand visit.
- **Grounded answers:** answers cite `[Manual: DOC, p.X, clause Y]` from **that brand's** manual. Brands that aren't catalogued fall back to the FixNexus universal guide, never to another brand's manual.
- **Honest pricing:** a brand visit is **free under warranty**. Out of warranty, FixNexus costs **80% of the brand rate**. The app also gives repair-or-replace advice.
- **Booking:** technicians are ranked by distance, skill, language and rating, with real free slots. Nothing is booked without an explicit confirmation. A visit OTP is issued, the SLA is tracked, and you can reschedule, cancel or rate.
- **Human help:** live agent chat (the agent sees the AI conversation), callback booking, a manual request form with **voice dictation**, and the helpline, WhatsApp and email.
- **Plans:** Care+ and Care Max subscriptions, and extended warranty from partner insurers.

**UI:** built on the Stitch "FixNexus AI" design system (teal for verified actions, indigo for AI, navy voice and 3D stages). Details in `docs/CODE_DOCUMENTATION.md`.

**For support staff**
- A dark sidebar console with global search (Ctrl/Cmd+K), CSV export and an **Invoice reviews** queue for devices added with doubtful invoices.
- An overview with a 14-day trend, SLA health, and breakdowns by status, city, language, brand and channel, plus urgent tickets.
- A ticket table and kanban board with filters. The ticket drawer shows the AI transcript, the translated technician brief and the timeline.
- Every change (status, reassign, note, callback update, request→ticket, purchase order) is **held as PENDING until the password is confirmed**. You get 3 attempts, it expires after 10 minutes, and everything is audited.
- Queues for live chats, callbacks and written requests. Technicians, parts inventory with purchase orders, customers, the knowledge base and the audit log.
- A **Gemini copilot** that you can type to, give a recorded voice command, or talk to over Gemini Live. It works over the ticket database with analytics tools (grouped breakdowns, a guarded read-only SQL query) and answers as a short summary plus a table ("which 5 cities have the most SLA-breached open tickets?"). Tables are built by code from the query results and any number in Gemini's sentence must appear in those results, so it cannot invent figures. It also proposes actions ("mark TKT-1001 resolved").

**Synthetic data** (deterministic, rebuilt in about 6 seconds): 45 device types, 126 brands, 2,008 models, 1,842 brand manuals (9,340 passages), 4,960 error codes, 2,438 inventory records across service hubs, 1,200 customers in 15 cities, 3,660 devices, 2,610 technicians with 130,500 slots, 980 tickets with timelines, 140 callbacks, 110 support requests, 8 human handoffs, 50 purchase orders, and 540 warranty offers. The 45 device types and 126 brand taxonomy entries remain stable; the operational dataset is expanded around them.

## Quick start

Requirements: **Node.js 22.5 or newer** (uses the built-in `node:sqlite`). A Gemini API key is optional.

```bash
git clone https://github.com/satyambasil18/OmniNexus-Original-.git
cd OmniNexus-Original-
npm install
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
# put your GEMINI_API_KEY in .env (optional, see below)
npm run dev                   # API on :3002, UI on http://localhost:5175
```

Production-style run (one port, built UI):

```bash
npm run build
npm start                     # http://localhost:3002
```

**Without a Gemini key** the app still works end to end: text chat, the help center and the support copilot run on the deterministic rules engine, and dictation uses the browser's speech recognition. Live voice/camera, sticker and invoice reading, and replies in the customer's own language need the key.

### Demo logins

The login page lists every persona; tap one to sign in.

| Who | Username / password | Why use it |
|---|---|---|
| Satyam Gupta, Gurugram (Hinglish, Care+) | `satyam` / `satyam123` | AC warranty ends in about 20 days (free brand visit); washer out of warranty (FixNexus 20% cheaper); fridge repair on the way |
| Meenakshi Iyer, Chennai (Tamil) | `meena` / `meena123` | Tamil conversation, Care Max |
| Aisha Siddiqui, Lucknow (Hindi) | `aisha` / `aisha123` | Uncatalogued brands (Zentro, Kelvix), so only FixNexus can service them |
| 11 more personas | `<name>` / `<name>123` | Bengali, Telugu, Kannada, Malayalam, Gujarati, Punjabi, Odia, Assamese, Urdu, English |
| Support lead | `admin` / `12345` (Support console tab) | Full console; the same password confirms actions |
| Agents | `agent.neha` / `neha123`, `agent.vikram` / `vikram123` | Agent view |

`user` / `user` still works and opens Satyam's account.

### Two-minute demo script

1. Pick **Satyam Gupta** in the persona dropdown and sign in, go to **Fix with AI**, and say or type *"Mera Daikin AC thanda nahi kar raha, E1 blink ho raha hai"*. The answer cites `DAIKIN-T03-MAN-2025` and says the warranty is active.
2. Click **See price & book**: the brand visit shows as **Free** (recommended) next to FixNexus ₹2,400. Pick a slot, confirm, then track the ticket and its OTP.
3. Open **Support** and start a live chat. Sign in to the console as **admin** in another browser, open **Queues**, then **Join chat** and reply.
4. In the console, open the ticket, click **On the way**, and enter password `12345`. The customer's timeline updates live.
5. Ask the copilot *"which 5 cities have the most SLA-breached open tickets?"* (summary + table), then *"show P1 tickets that breached SLA"*, then *"mark TKT-1001 as in progress"*. The password modal appears before anything changes.

## Tech stack

| Layer | Choice |
|---|---|
| UI | React 18, Vite 6, Tailwind CSS, Framer Motion, React Three Fiber (3D journey), lucide icons, Zustand |
| Realtime AI | Gemini Live over WebSocket from the browser with **ephemeral, server-locked tokens** (`@google/genai`) |
| AI (server) | Gemini text with function calling (model fallback chain), Gemini Vision (sticker, invoice), Gemini audio transcription |
| API | Node 22, Express, Zod validation, server-sent events for live updates |
| Data | SQLite via `node:sqlite` (WAL), deterministic synthetic seed |
| Deploy | One Docker container on **Google Cloud Run** (UI and API together), secret in Secret Manager |

## How Gemini is used, and what happens when it isn't available

```
Gemini Live (voice + camera, tools)  →  Gemini text chat with the same 23 tools  →  offline rules engine
        →  live human agent / callback / helpline 1800-000-3496
```

- **Gemini proposes, code decides.** Prices, warranty, triage, technician ranking and slot booking are deterministic server functions that Gemini calls as tools. A booking needs `user_confirmed=true` after the AI reads back the device, price, slot and technician.
- **Language:** the native-audio Live model auto-detects and follows the customer's language each turn (code-mixed Hinglish too). Text chat detects scripts and Hinglish markers. The technician gets a brief in their own language.
- **Safety:** smoke, sparks, burning or gas smell, shock or water near power (in English, Hinglish and Indian scripts) skips self-fix advice. The customer is told to isolate power and is escalated to a person as P1.
- **Fallbacks:** two failed tool calls lead to a handoff offer. A Live socket drop reconnects up to 3 times, then suggests text chat. A missing key means offline rules.

## Project structure

```
server/
  index.ts, app.ts          Express app (API + built UI), boot-time seeding
  config.ts, config/        env config, 31 languages
  db/                       schema (31 tables), connection
  seed/                     catalogue, personas, deterministic generator
  routes/                   public (auth, meta, SSE), customer (/api/me), admin (/api/admin)
  services/                 triage engine, tickets, support, RAG, vision, speech, agents, copilot, auth
  tests/                    node:test suites (domain rules, HTTP API, copilot safety)
src/
  user/                     customer app (Home, Assistant, Booking, Help, Tickets, Support, Plans)
  admin/                    support console (Overview, Tickets, Queues, Ops, Copilot, password gate)
  components/ live/ audio/  UI kit, charts, 3D flow, Gemini Live client, mic/speaker engine
docs/                       code documentation and screenshots
Dockerfile, cloudbuild.yaml, scripts/deploy-cloudrun.sh
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API (watch) + Vite dev server |
| `npm run seed` | Rebuild `data/fixnexus.db` |
| `npm test` | 43 tests: pricing, warranty, brand-correct citations, safety, language, SLA, auth scoping, password gate, copilot grounding, read-only SQL guard |
| `npm run typecheck` | TypeScript for UI and server |
| `npm run build` | Production UI build into `dist/` |
| `npm start` | Production server (serves `dist/` + API) |

## Configuration

See [`.env.example`](.env.example). Key variables: `GEMINI_API_KEY`, `GEMINI_FALLBACK_API_KEYS` (backup keys), `GEMINI_LIVE_MODEL`, `GEMINI_TEXT_MODEL`, `GEMINI_VISION_MODEL`, `GEMINI_FALLBACK_MODEL`, `GEMINI_EXTRA_MODELS`, `PORT`, `DB_PATH`, `RESEED_ON_BOOT`, `DEMO_MODE`, `CORS_ORIGIN`, `HELPLINE_NUMBER`, `WHATSAPP_NUMBER`, `SUPPORT_EMAIL`.

**Free-tier quota.** A free Gemini key allows about 5 text requests per minute per model. The app rotates across several Flash models and any backup keys when one is rate-limited, and the copilot uses at most 2–3 requests per question. For a live demo with many users, enable billing on the AI Studio project.

Model names change often. Set `GEMINI_LIVE_MODEL` to a Live (native-audio) model that your key can use, as listed in Google AI Studio. Then open `/api/health?checkLive=1`, which tries a real Live connection and reports the result.

## Docs

- [Code documentation](docs/CODE_DOCUMENTATION.md): architecture, flows, modules, data model, API reference, business rules
- [Push to GitHub](DEPLOY_GITHUB.md)
- [Deploy to Google Cloud Run](DEPLOY_GCP_CLOUD_RUN.md)

## Notes

All customers, phone numbers, manuals and prices are **synthetic demo data**. The helpline, WhatsApp and email values are placeholders; replace them before any real use. Set `DEMO_MODE=false` to hide the demo credentials on the login page.
