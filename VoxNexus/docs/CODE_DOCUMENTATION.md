# FixNexus AI — Code Documentation

This guide explains how the code is organised, how a request moves through the system, and the rules the app applies. It is written for a developer joining the project or a judge reviewing the build.

- [1. Architecture](#1-architecture)
- [2. Key flows](#2-key-flows)
- [3. Backend modules](#3-backend-modules)
- [4. Data model](#4-data-model)
- [5. Synthetic data](#5-synthetic-data)
- [6. API reference](#6-api-reference)
- [7. Frontend](#7-frontend)
- [8. Gemini integration](#8-gemini-integration)
- [9. Business rules](#9-business-rules)
- [10. Security and privacy](#10-security-and-privacy)
- [11. Fallbacks and error handling](#11-fallbacks-and-error-handling)
- [12. Testing](#12-testing)
- [13. Extending the app](#13-extending-the-app)

---

## 1. Architecture

One Node.js process serves the built React app and the JSON API. Gemini Live audio and video stream **directly between the browser and Google**, using a short-lived token that the server mints and locks. Every tool call Gemini makes comes back to our API, where it is validated, executed against SQLite, and audited.

```mermaid
flowchart LR
  subgraph Browser
    UI[React app<br/>customer + console]
    LC[GeminiLiveClient<br/>mic 16 kHz / speaker 24 kHz<br/>camera 1 fps]
  end
  subgraph CloudRun[Cloud Run container]
    API[Express API<br/>Zod validation]
    SVC[Services<br/>triage, tickets, RAG,<br/>support, copilot]
    DB[(SQLite<br/>node:sqlite, WAL)]
    SSE[SSE hub]
  end
  G1[Gemini Live API]
  G2[Gemini text / vision / audio]

  UI -- REST /api --> API
  UI -- EventSource /api/events --> SSE
  LC -- POST live/token --> API
  API -- authTokens.create (locked config) --> G1
  LC <-- WebSocket audio + video --> G1
  LC -- tool calls POST tools/:name --> API
  API --> SVC --> DB
  SVC -- chat w/ tools, vision, transcription --> G2
  SVC -- broadcastEvent --> SSE
```

| Concern | Where |
|---|---|
| HTTP app, static hosting, rate limit, JSON errors | `server/app.ts` |
| Boot, seeding, graceful shutdown | `server/index.ts` |
| Environment config and business constants | `server/config.ts` |
| 31 languages and script/Hinglish detection | `server/config/languages.ts` |
| Schema and connection | `server/db/schema.ts`, `server/db/connection.ts` |
| Synthetic world | `server/seed/*` |
| Routes | `server/routes/publicRoutes.ts`, `customerRoutes.ts`, `adminRoutes.ts` |
| Domain logic | `server/services/*` |

## 2. Key flows

### 2.1 Voice and camera repair session

```mermaid
sequenceDiagram
  participant C as Customer (browser)
  participant A as FixNexus API
  participant L as Gemini Live
  C->>A: POST /api/me/sessions {orderId?}
  A-->>C: session (device prefilled from wallet)
  C->>A: POST /api/me/live/token {sessionId}
  A->>L: authTokens.create (model, system prompt, 23 tools locked)
  A-->>C: ephemeral token (3 uses for reconnects, new sessions within 2 min, expires in 30 min)
  C->>L: connect(token), stream mic PCM + camera JPEG
  L->>C: toolCall identify_appliance / lookup_error_code / check_warranty ...
  C->>A: POST /api/me/tools/:name {sessionId, args}
  A-->>C: result (+ updated session)
  C->>L: toolResponse
  L-->>C: audio reply + transcripts (any language)
  C->>A: POST /api/me/messages (transcripts persisted)
  Note over L,A: Booking needs confirm_booking_and_create_ticket(user_confirmed=true)<br/>after the AI reads back device, price, slot, technician
```

The text chat (`POST /api/me/chat`) runs the same tools through Gemini function calling on the server, with a model fallback chain. If Gemini is unavailable, it falls back to the offline rules router.

### 2.2 Booking from the UI

`POST /api/me/quote` returns warranty status, both prices, a recommendation, and the ranked technicians with their free slots. `POST /api/me/tickets` requires `userConfirmed: true`. It refuses to double-book: it returns the open ticket if the same session, or the same wallet device, already has one. It then books the slot atomically, creates the ticket and its events, writes the translated technician brief, notifies the customer and broadcasts `ticket_updated`.

### 2.3 Password-gated staff action

```mermaid
sequenceDiagram
  participant S as Staff (console or copilot)
  participant A as API
  S->>A: POST /api/admin/actions {type, payload}  (or copilot proposes)
  A->>A: validateProposal (status machine, IDs, qty)
  A-->>S: pending action (status PENDING, expires in 10 min)
  S->>A: POST /api/admin/actions/:id/confirm {password}
  alt wrong password
    A-->>S: 403 "Wrong password. 2 attempt(s) left." (3rd failure → FAILED)
  else correct
    A->>A: execute (changeStatus / reassign / note / callback / convert / PO)
    A-->>S: EXECUTED + result, audit log, SSE action_executed + ticket_updated
  end
```

Each action runs once. Replays, expired actions and cancelled actions are rejected.

### 2.4 Human fallback

- **Live chat** (`/api/me/handoff`) creates or reuses one open conversation. It stores the last 12 AI messages so the agent has context. Safety reasons are marked `URGENT`. Agents claim, reply to and close chats from **Queues**.
- **Callback** (`/api/me/callbacks`) stores a date, time window and language. Agents move it through `REQUESTED → SCHEDULED → CALLED / NO_ANSWER → CLOSED`.
- **Request form** (`/api/me/requests`) stores the category, urgency, description (typed or dictated, with the language detected), contact preference and window. Agents can convert it into a ticket.

### 2.5 Add a device: scan, confirm, verify the invoice, add to the wallet

A draft-based state machine (`device_registrations`) keeps the wallet clean: nothing reaches `orders` until the customer says yes.

```mermaid
stateDiagram-v2
  [*] --> DRAFT: POST /me/devices/register/identify (photo or text)
  DRAFT --> PRODUCT_CONFIRMED: /confirm (brand, type, model, variant, "yes, exact product")
  PRODUCT_CONFIRMED --> INVOICE_CHECKED: /invoice (upload, read, authenticity score)
  PRODUCT_CONFIRMED --> COMMITTED: /commit path=WITHOUT_INVOICE
  INVOICE_CHECKED --> COMMITTED: /commit path=INVOICE (VERIFIED, or REVIEW + acknowledgement)
  INVOICE_CHECKED --> INVOICE_CHECKED: upload another invoice
  DRAFT --> CANCELLED: DELETE /register/:id
```

1. **Identify.** `identifyFromSticker` (Gemini Vision via `analyzeSticker`) or `identifyFromText` matches the brand, type and model against the catalogue and returns candidates and variants (same brand and type, same series first). It also returns the confidence and a photo-quality tip. Nothing is written to the wallet.
2. **Confirm.** The customer can edit brand, type, model and variant, and must tick "this is the exact product". Model numbers found in the catalogue also bring the launch year and MRP, which the invoice checks use.
3. **Invoice check.** `assessInvoice` reads the file with `analyzeInvoiceForensics` (fields plus visual flags) and then **code** scores it. Each check adds risk points; the sum is capped at 100:

| Check | What it does | Points if it fails |
|---|---|---|
| Document type | Must look like a purchase invoice | 100 (hard stop) |
| Brand and model match | Invoice against the confirmed product | 35 / 30 |
| Seller GSTIN | Format and check digit (not looked up on the GST portal) | 25 (bad), 8 (missing) |
| Totals | subtotal + tax = total, within 1% | 20 |
| Date | Not in the future, not before the model's launch year | 40 / 30 |
| Price | Within 30%–115% of the catalogue MRP | 12 |
| Reuse | Same file hash, or same seller and invoice number, on another account | 60 / 50 (hard stop) |
| Serial | Already registered to another account | 40 |
| File marks | AI tool names (Midjourney, DALL·E, Stable Diffusion, SynthID, IPTC `trainedAlgorithmicMedia`) or an editor (Photoshop, Canva, GIMP) in the file bytes or PDF producer | 45 / 20 |
| Visual inspection | Gemini flags (font mismatch, pasted regions, template wording, AI look) with severity | up to 50 + 30 |

   Verdict: **VERIFIED** under 25, **REVIEW** 25–54, **REJECTED** from 55 or on a hard stop. The result also contains the warranty end date (brand policy), the product-life estimate (age against the type's expected lifespan, life band, next service due) and every check with its explanation.
4. **Commit.** `commitRegistration` runs in one transaction and calls the existing `addDevice`. The device gets a **warranty basis**:

| Basis | When | Free brand visit? |
|---|---|---|
| `VERIFIED_INVOICE` | Verdict VERIFIED, or staff approved a REVIEW | Yes, while in warranty |
| `PROVISIONAL` | Verdict REVIEW and the customer acknowledged it | No, until staff approve. A support request ("Invoice verification") is opened with the failed checks |
| `SELF_DECLARED` | Added without an invoice | No. Upload the invoice later to verify |

   `checkWarranty` applies this rule only to devices that came through this flow, so seeded devices are unchanged. Staff review uses the password-gated action `DEVICE_REVIEW` (APPROVE or REJECT), and the customer is notified.

**Honesty rule.** The check cannot prove forgery. It gives a risk score and reasons, never accuses the customer, and sends doubtful cases to a person. Metadata can be removed, so "no AI marks" is shown as information, not as a pass.

## 3. Backend modules

| Module | Responsibility |
|---|---|
| `services/catalogue.ts` | Field cleaning; brand detection (longest match first, aliases, native-script names, guard for brands that are also common words); device-type detection (English, Hinglish, 10 Indian scripts); `inferApplianceContext`; unknown-brand check |
| `services/triageEngine.ts` | Sessions; `identifyAppliance` (wallet-aware, never exposes another customer's device); `lookupManual` (brand rows, then FixNexus Universal rows, **never another brand**); `checkWarranty`; `detectSafetyRisk` (multilingual, including gas odour); `triageDecision`; `quotePrice`; `findTechnicians` (score = skill + language + rating − distance − load + availability); slots (`getAvailableSlots` hides windows that have already started, `holdSlot`, `bookSlotAtomic`) |
| `services/ticketService.ts` | Status machine `TRANSITIONS`, `createTicket`, `changeStatus`, notes, reassign, reschedule, rating, `slaState`, `deadlineFor` (SLA clock starts at the booked visit) |
| `services/supportService.ts` | Helpline info, callbacks, support requests (convert to ticket), handoffs, queue position, messages |
| `services/customerService.ts` | Dashboard (stats, alerts, plan, unread), device detail, add device, notifications, plans, extended warranty, profile |
| `services/healthScore.ts` | Explainable 0–100 health score with factors and recommendations |
| `services/ragService.ts` | Retrieval limited to the detected brand's docs (or the universal guide), synonym expansion, Gemini JSON answer with inline citations, offline synthesis, `CLARIFY` when the device is unknown |
| `services/visionService.ts` | Sticker reading (brand, model, serial, error/LED, damage, safety concern, confidence) invoice reading, and `analyzeInvoiceForensics` (fields, GSTIN, totals, visual tamper flags) |
| `services/deviceRegistration.ts` | Guided add-device flow: identify (photo or text), confirm, invoice authenticity scoring (GSTIN checksum, arithmetic, dates, price, duplicates, file marks, Gemini visual flags), warranty and product-life preview, commit, staff review |
| `services/speechService.ts` | Audio-to-text for form dictation, admin voice commands and notes |
| `services/translateService.ts` | Technician brief templates in 14 languages, optional Gemini refinement |
| `services/agentPrompts.ts` | Customer and admin system instructions: language policy, workflow, grounding, safety, edge cases, fallbacks |
| `services/customerAgent.ts` | 23 customer tools, `executeCustomerTool` (audited, counts failures), `runChatTurn` (Gemini, then offline router), suggested next actions |
| `services/adminCopilot.ts` | 14 admin tools, proposals, password confirmation, cancel, dashboard stats, ticket search, `runCopilot` (Gemini, then offline command parser) |
| `services/liveTokens.ts` | Ephemeral Live tokens for customer (voice "Aoede") and admin (voice "Charon"); `probeLive` health check |
| `services/auth.ts` | scrypt passwords, opaque session tokens (12 h), role guards (`401` not signed in, `403` wrong role) |
| `services/sseHub.ts` | Server-sent events. Staff receive all events; a customer receives only events addressed to them. 25 s heartbeat |
| `services/audit.ts`, `notifications.ts`, `security.ts`, `gemini.ts` | Audit log, in-app notifications, hashing/OTP, Gemini client with timeout and model chain |

## 4. Data model

32 tables, grouped (the guided add-device flow adds `device_registrations`; it is created at boot with `CREATE TABLE IF NOT EXISTS`, so older databases need no reseed):

| Group | Tables |
|---|---|
| Catalogue and knowledge | `appliance_types`, `brands`, `models`, `parts_inventory`, `manuals`, `manual_chunks`, `error_codes`, `warranty_policies`, `pricing_rules` |
| People and auth | `customers`, `staff_users`, `auth_sessions` |
| Devices and field force | `orders` (devices in a wallet), `technicians`, `tech_slots` |
| Conversations | `triage_sessions`, `chat_messages` |
| Tickets | `tickets` (51 columns: device, issue, triage, warranty, citation, provider, technician, slot, languages, brief, prices, part, SLA, OTP, status, rating), `ticket_events` |
| Human support | `callback_requests`, `support_requests`, `handoffs`, `handoff_messages` |
| Commerce | `care_plans`, `subscriptions`, `warranty_offers`, `warranty_purchases` |
| Operations | `notifications`, `purchase_orders`, `pending_actions`, `audit_logs` |

Ticket statuses: `NEW, BOOKED, ASSIGNED, ON_THE_WAY, IN_PROGRESS, AWAITING_PARTS, RESOLVED, CLOSED, CANCELLED, ESCALATED`. Allowed moves:

| From | To |
|---|---|
| NEW | BOOKED, ASSIGNED, CANCELLED, ESCALATED |
| BOOKED | ASSIGNED, CANCELLED, ESCALATED |
| ASSIGNED | ON_THE_WAY, IN_PROGRESS, CANCELLED, ESCALATED, BOOKED |
| ON_THE_WAY | IN_PROGRESS, ASSIGNED, ESCALATED, CANCELLED |
| IN_PROGRESS | AWAITING_PARTS, RESOLVED, ESCALATED |
| AWAITING_PARTS | ASSIGNED, IN_PROGRESS, RESOLVED, ESCALATED, CANCELLED |
| RESOLVED | CLOSED, IN_PROGRESS |
| ESCALATED | ASSIGNED, IN_PROGRESS, RESOLVED, CANCELLED |
| CLOSED, CANCELLED | (final) |

## 5. Synthetic data

`server/seed/seed.ts` uses a seeded PRNG (`mulberry32(20261204)`), so every boot produces the same world. Dates are relative to "now", so warranties and SLAs always look current. The expanded build takes about 6 seconds, including 130,500 service slots, and Cloud Run reseeds into `/tmp` on every cold start.

| Entity | Count | Notes |
|---|---|---|
| Device types | 45 | Each has an icon, category, lifespan, service interval and parts list |
| Brands | 126 | 121 catalogued with price multipliers and origin, plus 5 uncatalogued (Zentro, Kelvix, Aurora Home, Nuvio, Cresta) |
| Models | 2,008 | Expanded model families across the existing brand and device taxonomy |
| Manuals / passages | 1,842 / 9,340 | Original brand manuals plus matching field-diagnostics editions, app guides, and universal guides; both editions retain brand-correct citations |
| Error codes | 4,960 | Per brand × type and companion field edition, with self-fix steps, safety flag, turnaround, probable part |
| Parts | 2,438 | Two hub records per compatible part, with stock, reorder threshold, warehouse, supplier, lead time |
| Customers | 1,200 | 14 personas with logins, plus generated customers in 15 cities |
| Devices | 3,660 | Purchase date, warranty end, extended cover, usage, last service |
| Technicians / slots | 2,610 / 130,500 | 100 FixNexus specialists per city, plus two authorised coverage sets for the 25 core brands and partner brands |
| Tickets / events | 980 / 4,739 | Doubled historical and persona scenarios; open tickets spread over the last 2.5 days |
| Callbacks / requests / handoffs | 140 / 110 / 8 | Added human support cases cover language, safety, warranty, repeat repair, and other escalation reasons |
| Plans / warranty offers / purchase orders | 3 / 540 / 50 | Three plans remain the product tiers; six synthetic warranty providers and a larger reorder queue give the operations console more coverage |

Persona highlights: Satyam's Daikin AC is in warranty with about 20 days left, her LG washer is out of warranty, and her Samsung fridge repair is on the way. Aisha owns uncatalogued brands. Each persona speaks a different language.

## 6. API reference

All responses are JSON `{ ok: boolean, ... }`. Errors return `{ ok: false, error }` with a meaningful status (`400` validation, `401` not signed in, `403` wrong role or wrong password, `404`, `409`, `422` rule violation, `429` too many sign-ins).

**Public** (`/api`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Status, models, catalogue counts; `?checkLive=1` tries a real Live connection |
| GET | `/meta` | Languages, cities, device types, brands, helpline, demo personas/staff (when `DEMO_MODE`) |
| POST | `/auth/login` | `{username, password, portal: USER\|STAFF}` → `{token, user}` |
| POST | `/auth/signup` | New customer account |
| GET | `/auth/me` · POST `/auth/logout` | Current user, sign out |
| GET | `/events?token=` | Server-sent events stream |

**Customer** (`/api/me`, customer token)

| Method | Path | Purpose |
|---|---|---|
| GET | `/dashboard` | Profile, devices (health, warranty, open ticket), stats, alerts, plan |
| GET / POST | `/devices/:orderId`, `/devices` | Device detail; add a device |
| POST | `/devices/scan-invoice` | Gemini Vision invoice reading (older quick scan) |
| POST | `/devices/register/identify` | Start a draft from a sticker photo (`dataUrl`) or a typed `description`; returns `draftId` and the detected product |
| POST | `/devices/register/:draftId/confirm` | Customer confirms brand, type, model, variant (`confirmed: true`) |
| POST | `/devices/register/:draftId/invoice` | Upload the invoice; returns verdict, risk score, checks, warranty and product-life preview |
| POST | `/devices/register/:draftId/commit` | `{confirmed, path: INVOICE or WITHOUT_INVOICE, acknowledgeReview?}` adds the device to the wallet |
| DELETE | `/devices/register/:draftId` | Cancel the draft |
| PATCH | `/profile` | Language, address |
| GET / POST | `/notifications`, `/notifications/read` | Inbox |
| GET / POST | `/plans`, `/plans/subscribe`, `/warranty/extend` | Plans and extended warranty (`confirm: true` required) |
| POST / GET / PATCH | `/sessions`, `/sessions/:id` | Assistant session (device context, language) |
| POST | `/live/token` | Ephemeral Gemini Live token |
| POST | `/tools/:name` | Execute a Live tool call |
| POST | `/chat` | Text turn (Gemini with tools, then offline rules) |
| POST | `/messages` | Persist voice transcripts |
| POST | `/vision/sticker` | Read a sticker or device photo |
| POST | `/rag` | Help center Q&A with citations |
| POST | `/transcribe` | Dictation |
| POST | `/quote` | Warranty, prices, technicians with slots |
| POST / GET | `/tickets`, `/tickets/:id` | Book (`userConfirmed: true`), list, detail |
| POST | `/tickets/:id/cancel`, `/reschedule`, `/rate` | Manage a ticket |
| GET | `/support` | Helpline, my callbacks, requests, live chat |
| POST | `/callbacks`, `/requests`, `/handoff`, `/handoff/:id/messages` | Human support |

**Console** (`/api/admin`, staff token)

| Method | Path | Purpose |
|---|---|---|
| GET | `/overview` | KPIs, 14-day trend, breakdowns, SLA mix, urgent list |
| GET | `/tickets`, `/tickets/:id` | Search; full detail with allowed next statuses, technician options, transcript |
| GET / POST | `/actions`, `/actions/:id/confirm`, `/actions/:id/cancel` | Propose, confirm with password, cancel (type `DEVICE_REVIEW` approves or rejects an invoice) |
| GET | `/device-reviews` | Registrations waiting for invoice review, with the failed checks |
| GET | `/callbacks`, `/requests`, `/handoffs`, `/handoffs/:id` | Queues |
| POST | `/requests/:id/review`, `/handoffs/:id/claim`, `/handoffs/:id/close`, `/handoffs/:id/messages` | Queue work |
| GET | `/technicians`, `/inventory`, `/customers`, `/knowledge`, `/knowledge/:docId`, `/audit` | Operations views |
| POST | `/copilot`, `/transcribe`, `/live/token`, `/tools/:name` | Copilot (text, voice command, Live voice) |

## 7. Frontend

| Path | Contents |
|---|---|
| `src/App.tsx` | Boot (`/meta`, `/health`, `/auth/me`), role switch, SSE connection, toasts |
| `src/lib/` | `api.ts` (fetch wrapper; a 401 signs the user out), `hooks.ts` (`useData` with live-event refetch, `useServerEvents`), `router.ts` (hash routes), `format.ts` (₹, dates, status colours, SLA text) |
| `src/store/` | `app.ts` (user, meta, toasts, last SSE event), `live.ts` (assistant state: transcript, turn state, levels, session, suggestions) |
| `src/live/GeminiLiveClient.ts` | Role-aware Live client: token, mic/camera streaming, tool forwarding, transcripts, barge-in, resumption, 3 reconnects |
| `src/audio/AudioEngine.ts` | AudioWorklet mic capture (16 kHz PCM), noise gate, 24 kHz playback, level meters, cues |
| `src/components/` | UI kit (`ui.tsx`: modal and drawer portals, error boundary, stats, pills, health ring), `charts.tsx` (SVG trend, bars, donut, level bars), `widgets.tsx` (voice dictation, password modal, helpline bar, language picker), `Flow3D.tsx` + `FlowStrip.tsx` (3D journey with a 2D fallback), `icons.tsx` |
| `src/pages/Login.tsx` | Persona picker, staff login, sign-up |
| `src/user/` | `UserApp` (shell, notifications), `Home`, `DeviceDrawer`, `Assistant`, `BookingPanel`, `HelpCenter`, `Tickets`, `Support`, `Plans` |
| `src/admin/` | `AdminApp` (shell, badges, toasts), `Overview`, `TicketsBoard`, `Queues`, `Ops` (technicians, inventory, customers, knowledge, audit), `Copilot`, `actions.tsx` (password-gate provider) |

The UI is dark, glassy and animated (Framer Motion), with a React Three Fiber journey. It respects `prefers-reduced-motion`, has visible focus rings and ARIA labels, and uses a bottom tab bar on mobile. Heavy views are lazy-loaded.

## 8. Gemini integration

| Use | Model setting | Code |
|---|---|---|
| Real-time voice + camera with tools | `GEMINI_LIVE_MODEL` | `liveTokens.ts`, `src/live/GeminiLiveClient.ts` |
| Text chat and copilot with function calling | `GEMINI_TEXT_MODEL`, then `GEMINI_FALLBACK_MODEL` | `customerAgent.ts`, `adminCopilot.ts` |
| Sticker and invoice reading | `GEMINI_VISION_MODEL` | `visionService.ts` |
| Dictation and voice commands | text model with audio input | `speechService.ts` |
| Grounded answers (JSON schema) | text model | `ragService.ts` |
| Technician brief polish | text model | `translateService.ts` |

**Locked ephemeral tokens.** `authTokens.create` sets `uses: 3` (enough for reconnects), a 2-minute window to open a session, a 30-minute expiry, and `liveConnectConstraints` with the model, the system instruction (which includes the customer's devices and context) and the tool declarations. The browser can't change the prompt or add tools. The API key never reaches the browser.

**Language.** Native-audio Live models choose the output language themselves, so the system instruction asks the model to detect the customer's language each turn and reply in it, keeping technical words, model numbers and citations exact. `speechConfig.languageCode` is deliberately not set.

## 9. Business rules

| Rule | Value / logic |
|---|---|
| FixNexus price | `round(brand_authorised_price × 0.80)`; brand price = base price for the type × brand multiplier |
| Under warranty | Brand-authorised visit is free and recommended; physical or liquid damage is excluded |
| Uncatalogued brand | FixNexus only, universal manual, no authorised option |
| Repair or replace | Advise exchange when repair plus part is over 50% of the purchase price, or the device is past its expected life |
| Triage | Safety → `ESCALATE_TO_HUMAN` (P1). Safe self-fixable fault → `SELF_FIX`, one step at a time. Otherwise `DISPATCH` (`DISPATCH_FIXNEXUS_ONLY` for unknown brands) |
| Priority | P1 safety; P2 Care+ / Care Max members; P3 others (seeded history also uses P4 for minor self-fixable faults) |
| SLA | Turnaround from the error code (default 4 h, 2 h for safety). The clock starts at the booked visit window. `AT_RISK` under 60 minutes, `BREACHED` past the deadline |
| Technician ranking | +30 skill, +20 language, +10 × rating, −2.5 × km, −1.5 × active jobs, + free slots (max 10) |
| Health score | 100 minus age, usage, repairs, open issue, overdue service and expired warranty penalties. ≥80 Excellent, ≥65 Good, ≥45 Fair, otherwise At risk |
| Warranty basis | A device added through the guided flow gets a free brand visit only with `VERIFIED_INVOICE`. `PROVISIONAL` and `SELF_DECLARED` show the warranty dates but `covered = false` |
| Invoice risk | VERIFIED below 25, REVIEW 25 to 54, REJECTED from 55 or on a hard stop (not an invoice, file or invoice number used by another account) |
| Pending actions | 10-minute expiry, 3 password attempts, run once |
| Tool failures | After 2 consecutive failures the assistant offers a person, a callback or the helpline |

## 10. Security and privacy

- Passwords are hashed with scrypt and a per-user salt. Session tokens are random and opaque, expire after 12 hours, and are stored server-side.
- Role guards: customers can only reach `/api/me`; staff reach `/api/admin`. Every customer query is filtered by `customer_id`. A typed or photographed serial number never reveals another customer's purchase. A session can only be linked to the customer's own devices.
- Staff write actions need the password again and are audited (proposal, failed attempt, execution).
- Sign-in is rate-limited (10 per 5 minutes per IP and username). Requests are validated with Zod; the JSON limit is 12 MB. Malformed JSON gets a JSON 400.
- Headers: `nosniff`, a strict referrer policy, and a permissions policy that allows camera and mic only for this site. Hashed assets are cached as immutable; `index.html` uses `no-cache`.
- Gemini keys stay on the server, and Live uses short-lived locked tokens.
- `DEMO_MODE=false` hides demo credentials. The SSE token is passed in the query string because `EventSource` can't send headers; it is the same short-lived session token.

## 11. Fallbacks and error handling

| Failure | Behaviour |
|---|---|
| No Gemini key | Text chat and copilot use the offline rules; RAG uses local synthesis; dictation uses browser speech recognition; the UI explains this once |
| Gemini model error or timeout | Next model in the chain, then offline rules |
| Live socket drops | Session resumption handle, up to 3 reconnects, then a prompt to use text |
| Camera or mic denied | Upload a photo or type; the assistant keeps working |
| Unclear photo | Retake tips (confidence below 0.65); the customer must confirm what was read |
| Safety words | Isolate-power instruction, P1 escalation, live agent |
| Slot taken meanwhile | Atomic booking fails cleanly; pick another slot |
| Same device already booked | Returns the existing ticket instead of a duplicate |
| A UI section crashes (e.g. WebGL lost) | An error boundary shows a retry; the 3D flow falls back to a 2D strip |

## 12. Testing

```bash
npm test          # node:test via tsx, about 3 s, seeds throwaway databases
npm run typecheck
```

- `server/tests/domain.test.ts` (23 tests): catalogue size, personas, authorised partners per city, brand/device/language detection (including Tamil, Hindi, Telugu), 80% pricing, free in-warranty visit, unknown brand routing, warranty for Satyam's devices, damage exclusion, Daikin and HP citations, universal fallback, clarify, multilingual safety, ticket creation, status machine, SLA from the visit, health score bands.
- `server/tests/deviceRegistration.test.ts` (9 tests): GSTIN checksum, file marks, confirm-before-invoice, verified commit, rejected invoice, reused file, REVIEW with acknowledgement and staff approval, add without invoice, seeded devices unaffected. The invoice reader is stubbed, so no Gemini key is needed.
- `server/tests/api.test.ts` (16 tests; 2 cover the add-device endpoints and customer isolation): health/meta, logins, console and cross-customer isolation, serial privacy, malformed JSON, sign-up, the Hinglish chat → quote → confirm → book → no double-booking flow, handoff/callback/request, RAG safety, the password gate (wrong, correct, replay, lockout), invalid transitions, copilot answers and proposals, every console endpoint.
- A Playwright walkthrough (login, wallet, device drawer, chat, booking, ticket, help, support, plans, mobile, console, password gate, queues, inventory, copilot, knowledge, audit) ran with zero console errors. Screenshots are in `docs/screenshots`.

## 13. Extending the app

- **Add a brand:** add a line to `EXTRA_BRANDS` in `server/seed/catalogueExtra.ts` (`name|multiplier|origin|groups`). The seed creates its manuals, error codes, parts, models and authorised partners.
- **Add a device type:** add an entry to `EXTRA_TYPES` (parts, prices, lifespan) and an icon in `TYPE_ICONS`, then a detection pattern in `services/catalogue.ts`.
- **Add a customer tool:** declare it in `CUSTOMER_TOOLS`, implement it in `executeCustomerTool`, and add a label in `src/user/Assistant.tsx` (`TOOL_LABEL`). Live tokens pick it up automatically.
- **Add a staff action:** add a summary in `SUMMARIES`, validation in `validateProposal`, execution in `confirmAction`, then call `propose(type, payload)` from the UI.
- **Add a language:** add it to `SUPPORTED_LANGUAGES` (and script ranges or markers in `detectLanguageFromText`), plus labels in `translateService.ts` for technician briefs.
- **Real database:** the services take a `DatabaseSync` handle. To run several instances, move to Cloud SQL (PostgreSQL) and replace the in-memory SSE hub with Pub/Sub or Redis.


## Update, 4 Dec 2026: Gemini copilot over the database, quota handling, fresh UI

**Support copilot (`server/services/adminCopilot.ts`).**
- Each question takes at most three Gemini requests. A *plan* request picks the tools, which can run in parallel. A second plan request runs only for follow-ups or when a filter matched nothing. A tool-free *answer* request then writes the summary.
- New tools:
  - `ticket_breakdown`: grouped counts, open, resolved, SLA breached, average rating and revenue, with `sort_by`.
  - `run_readonly_sql`: one `SELECT`/`WITH` statement. Write and DDL keywords, secret columns (passwords, salts, tokens, OTPs) and multiple statements are refused. The query runs on a separate `readOnly: true` connection, and secret-looking columns are stripped from the results.
- Grounding:
  - `tablesFromTools()` builds Markdown tables straight from tool rows. Columns that are empty for that result are hidden, and the "top N" in the question caps the rows.
  - `numbersGrounded()` rejects Gemini's sentence if it holds a number that is not in the results, and a data-only summary replaces it. This was added after testing caught a fallback model inventing a brand table.
- Tool parameters use enums: a `status` of `OPEN` means every unresolved ticket.

**Quota and model handling (`server/services/gemini.ts`).**
- `withModelFallback()` tries every model in `GEMINI_TEXT_MODEL`, `GEMINI_FALLBACK_MODEL` and `GEMINI_EXTRA_MODELS`, then repeats on each key in `GEMINI_FALLBACK_API_KEYS`.
- A model that returns 429 cools down for the retry delay the API reports, so later requests skip it.
- `fastThinking()` sets low thinking on Gemini 3.x Flash models: about 2 s per tool turn, against 25 s or more by default.
- Live ephemeral tokens also try each key in turn.

**Customer assistant.**
- Voice no longer falls back to text when the server's health check hasn't loaded yet.
- "Talk to FixNexus" and "Show the problem" start voice straight away (`start=1`).
- The assistant links the matching wallet device automatically (`autoLinkWallet`).
- Letter-only error codes such as LG `OE` are detected (`findErrorCode`).
- AI replies are rendered as Markdown (`src/components/Markdown.tsx`, which builds React elements and never uses `innerHTML`).

**UI.**
- Light "fresh home" theme: an off-white canvas, teal as the primary colour, indigo for AI elements and a coral accent.
- New hero illustration (`public/hero-home.svg`).
- Demo personas are chosen from a searchable dropdown (`PersonaPicker`).
- The 3D journey is steady: no bobbing labels, and the camera fits the path to the card width. This fixed the "shaking icons".
- The header adapts at medium widths (icons only below `lg`).
- On phones, `.grid > * { min-width: 0 }` keeps rows of chips from widening the page.
- The copilot panel can be widened for tables, and actions that have run show as *Done*.

**Tests.** `server/tests/copilot.test.ts` adds 6 tests for grounding, table caps, sorting, the SQL guard and letter-code detection (43 tests in total).

## Update: guided "Scan new device" flow

- **Home:** a **Scan new device** button in the hero and in the Device wallet header opens a 5-step dialog: Scan, Confirm, Invoice, Check, Wallet (`src/user/AddDeviceWizard.tsx`). The camera uses `getUserMedia` with a photo-upload fallback and a typed-description option.
- **Backend:** `server/services/deviceRegistration.ts`, table `device_registrations`, five endpoints under `/api/me/devices/register`, `GET /api/admin/device-reviews`, and the `DEVICE_REVIEW` action in the password-gated pipeline.
- **Warranty:** `checkWarranty` respects the warranty basis (see 2.5). `GET /me/devices/:id` also returns `registration`, and the device drawer shows an invoice badge.
- **Tests:** 54 in total (`npm test`), 11 of them new for this flow.

## Update, 6 Dec 2026: Stitch UI (the demo UI)

The app now follows the Stitch export in `stitch_fixnexus_ai_repair_assistant/` (6 screens plus `fixnexus_ai_design_system.md`). The backend, 3D journey and tests are unchanged apart from the additions listed below.

**Design tokens** (`tailwind.config.js`, `src/index.css`): Tailwind palettes `teal`, `cyan`, `indigo`, `violet`, `rose` are remapped to the Stitch values, so older utility classes pick up the new look. Extra tokens: `stage.*` (navy `#0B132B`, surface, border, teal/indigo glow) and `fx.*` (canvas `#F8F9FF`, container greys, ink, line, amber, soft tints). Component classes: `.card` (14px radius, 1px line border), `.btn-primary` (teal-700), `.btn-ghost`, `.input`, `.stage`, `.stage-grid`, `.stage-ctx` (ghost buttons on navy), `.g-ring` (Google ring), `.mono-id`. Fonts: Space Grotesk (headings and KPIs), Inter (UI), JetBrains Mono (IDs, error codes, OTP, helpline). Motion: orb breathing, ring spin, aurora drift; all disabled under `prefers-reduced-motion`.

**Shared pieces:** `src/components/brand.tsx` (`LogoRing`, `GoogleOrb` with idle/listening/speaking/thinking states). Stitch images live in `public/stitch/` (`login-hero.webp`, `daikin-ac.webp`). Two other Stitch images (IFB washer, viewfinder, scan product) are links that need a Google sign-in and could not be downloaded; the app uses appliance icons and the live camera instead.

**Screens**
- Login: ring logo, helpline pill, "Demo data is synthetic" chip, Stitch hero image over the navy 3D journey, **Forgot password?** dialog (fills the demo login).
- Customer Home: navy hero (Gemini Live language chip, Talk to FixNexus, Show the problem, Search manuals, Scan new device, plan chip, tappable orb), needs-attention card with Dismiss and action, separate 3D journey stage, KPI row, filter chips ALL/ATTN/WARR/EXP plus categories, wallet cards with **Fix now** and **Details**, dashed **Add a home appliance** card, Tip of the day.
- Fix with AI: navy voice stage with orb and turn-state chips; **Mute** and **Interrupt** (new: `AudioEngine.setMuted`, `GeminiLiveClient.setMuted/interrupt`); **Try safety case** (sends a real smoke-from-microwave message that escalates to a human); **Talk to a person**; helpline button in the side panel.
- Booking dialog: **Back** and **Talk to a person** added beside Confirm booking.
- Tickets: filter chips All/Open/In progress/Done, indigo translated service brief with manual citation, Reschedule/Cancel/Rate unchanged.
- Staff console: dark navy sidebar with P1/queue/review badges, user card with Sign out, global search (**Ctrl/Cmd+K**, opens the ticket table filtered by text), **Export** (downloads all tickets as CSV from `GET /admin/tickets`), Daily ticket volume with **Live** badge, Top technicians and Parts to reorder cards (from `/admin/technicians` and `/admin/inventory?status=NEEDS_ORDER`).
- **Invoice reviews** (new staff section, `src/admin/DeviceReviews.tsx`): lists `GET /admin/device-reviews` with risk score and failing checks; Approve and Reject go through the normal password-gated `DEVICE_REVIEW` action.

**Not copied from Stitch on purpose:** the login "Test error" button and the "Offline frame" button (the app already shows an "Offline rules" chip when no Gemini key is set).
