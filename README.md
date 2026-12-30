# RahatRelay — Tide Ledger

RahatRelay is a **year-round dual-mode web platform**: an **offline-first flood rescue and relief coordination desk** plus a **daily-life home help desk** (DIY repair guidance, PKR cost estimates, and a local provider marketplace). It is a web application: a thin browser client talks to a Java 21 HTTP server backed by SQLite. All graded SCD logic (ADTs, generics, concurrency, locking, sync, services) stays in Java.

The refreshed interface follows a calm, futuristic flood-atlas direction. Its implementation and assets are original; the design process was informed by [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0).

> The browser client is built from `frontend/` into `src/main/resources/web` and served by Java on **port 8080** as a single-port app; the REST API and SSE run on the same server.

## 1. The real-life problem it solves

During a flood, phone networks fail, roads wash out, and requests arrive by call, WhatsApp and word of mouth. Without one shared desk:

- the same boat/team is dispatched twice,
- vulnerable households are missed,
- nobody can explain who got help first.

During the rest of the year, the same local desk helps households with electrical, plumbing, sanitary, appliance, civil and cleaning problems: it explains whether a repair is safe to attempt, gives step-by-step DIY plans in English / اردو / Roman Urdu, estimates parts, labour and total cost in PKR, and connects residents with approved local providers and bookable service slots.

RahatRelay provides one local command desk where residents receive a tracked ticket, coordinators see an explainable priority queue, boats are reserved safely, food stock cannot be oversold, and every action is written to a tamper-evident hash-chained activity ledger. Requests queued offline are synced later without creating duplicates. On sign-in, the desk greets each person by their display name (`Assalam-o-Alaikum, <Name>!`) and offers role-specific assistance. A trilingual voice-enabled Rahat AI companion collects rescue details and a grounded Coordinator Copilot answers desk questions from live records.

## 2. Run the project

The React/Vite UI **is** the app. It builds into the Java static folder (`src/main/resources/web`), and the Java server serves it — together with the REST API and live SSE — on **one port: 8080**. Requirements: JDK 21+, Node.js `^20.19.0 || >=22.12.0`, and Maven for the Java build/tests.

```powershell
# 1. Build the UI into src/main/resources/web (single source of truth)
npm ci
npm run build

# 2. Build and test the Java server
mvn test
mvn package

# 3. Start the whole app on port 8080
java -cp "target/classes;target/lib/sqlite-jdbc-3.49.1.0.jar" com.rahatrelay.web.Main 8080
```

Open **http://localhost:8080** — the UI, the API under `/api`, and live updates at `/api/events` all run on this single port. No second server is required.

> While editing the UI, `npm run dev` can start a Vite dev server that proxies `/api` to the Java server on 8080 for hot reload. This is a development convenience only; the shipped app is the single-port 8080 build above.

The UI uses React, Animate UI's Base UI accordion primitive, and locally bundled Motion/Framer Motion animations — including the 5-chapter cinematic landing scroll on the Home page, tide-swell card reveals, spring `AnimatePresence` AI drawers, and `whileTap={{ scale: 0.97 }}` on pill action/nav controls. VengeanceUI-style animated navigation and Uiverse-style interaction cues are implemented as local adaptations rather than remote imports. The palette is **Couture Tide** (midnight navy `#061124`/`#0B1B33`/`#132B4D`, warm sand `#EAD6B7`/`#F7EBD6`/`#C3AE92`, anodized coral `#FF7A68`/`#FFA495`/`#C84638`) with frosted glass (`backdrop-filter: blur(20px) saturate(140%)`), champagne hairlines and tide-light ambient drift. Oval/pill buttons use `--pill-radius: 9999px`, `--pill-pad-x: 22px`, `--pill-bevel` and `--pill-glow`; long form inputs, selects and tabular containers stay rounded rectangles. All motion respects `prefers-reduced-motion` and the **Reduce motion** toggle. The Animate UI license notice is included in the build.

### Vercel deployment & database connection

When deployed on Vercel, [vercel.json](vercel.json) builds the UI into `src/main/resources/web` and routes all `/api/*` requests to the serverless handler in [api/index.js](api/index.js), which auto-selects a database driver in this priority order:

1. **External Java backend proxy** (`RAHATRELAY_BACKEND_URL`): forwards `/api/*` directly to your hosted Java 21 server (`Dockerfile` included; `Main.java` reads `PORT`, `HOST`, and `DB_PATH`).
2. **PostgreSQL (permanent cloud DB)** (`DATABASE_URL`, `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING`, or `NEON_DATABASE_URL`): connects via `pg` (Neon, Supabase, Vercel Postgres) with schema auto-creation, seeding, transactional assignment/claims, and advisory-locked audit hash chaining.
3. **Turso / libSQL (permanent cloud SQLite)** (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`): connects via the libSQL HTTPS pipeline API.
4. **Automatic SQLite fallback (zero-config)**: uses `node:sqlite` or bundled inline `sql.js` WebAssembly (`/tmp/rahatrelay.db` on Vercel, or `RAHATRELAY_DB_PATH` locally). Note that `/tmp` on Vercel is ephemeral across cold starts unless you attach Postgres or Turso in Vercel Project → Settings → Environment Variables.

You can also inspect the live connected driver and persistence status in the UI under **Team account → Connected storage backend**, or override the backend URL in-browser if hosting the Java server separately.

### Starter accounts (seeded on startup)

| Username | Password | Role | Can do |
|---|---|---|---|
| `admin` | `admin123` | ADMIN | everything, including approving provider listings (`Ayesha Khan`) |
| `coord` | `coord123` | COORDINATOR | assign resources, manage operations, claim supplies, approve listings, use Copilot (`Bilal Ahmed`) |
| `volunteer` | `vol123` | VOLUNTEER | volunteer identity (`Sara Malik`) |
| `electrician` | `electric123` | PROVIDER | publish electrical listings, accept/complete bookings (`Raza Electrical`) |
| `plumber` | `plumber123` | PROVIDER | publish plumbing listings, accept/complete bookings (`Zainab Plumbing`) |
| `sanitary` | `sanitary123` | PROVIDER | publish sanitary listings, accept/complete bookings (`Hamza Sanitary Works`) |
| `technician` | `tech123` | PROVIDER | publish appliance listings, accept/complete bookings (`Faisal Appliance Care`) |

Provider listings submitted by a provider start as `PENDING`; an admin/coordinator approves them before they appear in the public marketplace. Signing in as an admin auto-approves listings you publish. Requests and home-service bookings can be submitted as a guest; signing in enables privileged actions. Passwords are stored as salted PBKDF2 hashes. Session tokens are stored as hashes in SQLite, so sessions can survive a server restart until they expire or are revoked.

### Identity and permission matrix

The Java `RolePermissions` policy is the server-side source of truth for role capabilities. The browser may use these permissions to hide or disable controls, but API checks remain authoritative. Coordinator/Admin permissions also gate ledger verification and the crisis simulation.

| Role | Current policy capabilities |
|---|---|
| Guest | Public request submission and existing public read endpoints; no authenticated permissions |
| RESIDENT | Read/create requests, read resources/donations, manage own profile |
| VOLUNTEER | Resident basics, update availability, read/update assigned runs |
| DONOR | Read/create donations, read resources/requests, manage own profile |
| SHELTER_MANAGER | Read requests/resources/donations, manage shelter/claims, own profile |
| PROVIDER | Create own service listings (`listings.create`), view and manage incoming home bookings (`HOME_REQUESTS_MANAGE`), manage own profile |
| COORDINATOR | Read/create/assign requests, manage resources/donations, claim food, approve/suspend provider listings (`listings.approve`), read audit/shelters |
| AGENCY_ADMIN | Coordinator capabilities plus scoped user/invitation/shelter administration and reports |
| SUPER_ADMIN | All defined permissions, including tenant management |
| AUDITOR | Read-only requests/resources/donations, audit and reports |
| ADMIN | Full-access administrative role |

`AccountStatus` defines `ACTIVE`, `PENDING_APPROVAL`, `SUSPENDED`, `DEACTIVATED`, and `LOCKED`. Five consecutive invalid passwords lock an active account. The seeded starter accounts are active. Current implementation persists hashed session tokens in SQLite with an eight-hour sliding expiry.

### Role-based access — what each role actually sees

The UI hides the parts of the left-rail navigation a role may not use, so a Guest or a Resident never sees the staff dispatch desks. The page-access policy below mirrors `RolePermissions`; `frontend/src/App.jsx` (`PAGE_ACCESS`) applies it in the UI, and the server still enforces every call.

| Nav page | Hidden until the signed-in user has… | Visible to |
|---|---|---|
| Home, Request help, Track request | (public) | everyone |
| Home help & brands | (public) | everyone |
| How to use, Sign in / account | (public) | everyone |
| **Dispatch requests** (`command`) | `requests.assign` | COORDINATOR, AGENCY_ADMIN, ADMIN, SUPER_ADMIN |
| **Food & supplies** (`relief`) | `donations.claim` / `donations.manage` / `donations.create` | DONOR, SHELTER_MANAGER, COORDINATOR, AGENCY_ADMIN, ADMIN, SUPER_ADMIN |
| **Activity record** (`logbook`) | `audit.read` | COORDINATOR, AGENCY_ADMIN, AUDITOR, ADMIN, SUPER_ADMIN |
| **Provider portal** (`provider`) | `listings.create` / `home.requests.manage` | PROVIDER, COORDINATOR, AGENCY_ADMIN, ADMIN, SUPER_ADMIN |

So a Guest / Resident / Volunteer sees only the public pages (**Get help** and **More** groups — six clean navigation items); a Donor additionally sees Food & supplies; a Provider additionally sees the Provider portal; an Auditor additionally sees the Activity record; a Coordinator/Admin sees all four staff desks under **Response desk**. If the current page becomes inaccessible (for example after signing out), the UI returns to Home automatically. Buttons inside a visible page (assign, claim, verify, crisis surge, listing approval) stay individually disabled unless the exact permission is held.

Identity APIs currently available:

- `POST /api/auth/otp/request` with `phone` and `purpose` (`REGISTRATION`, `SIGN_IN`, `PASSWORD_RESET`, or `INVITATION`). With no live SMS gateway configured, the local gateway is used and the response echoes `demoCode` so the flow works offline; once a real gateway (for example Twilio) is configured, the code is never returned in the response.
- `POST /api/auth/otp/verify` with `challengeId`, `code`, and optionally the expected `phone`/`purpose`.
- `POST /api/invites` with a bearer session and `role` (`COORDINATOR` or `SHELTER_MANAGER`); `AGENCY_ADMIN` or the `ADMIN` role can issue a single-use token.
- `POST /api/invites/accept` with invitation token, verified phone, OTP challenge/code, username, and a 12-character-minimum password.
- `POST /api/admin/users/status` with a bearer session, target `username`, `status`, and required `reason` for suspension/deactivation; only authorized admins can perform valid state transitions.

### Identity foundation implementation status

Versioned, additive SQLite migrations (1–5) preserve the original tables and rows while adding organization/district columns, session/OTP/invitation storage, audit metadata, service listings and home-service bookings. The permission policy currently protects resource management, donations management/claims, assignments, provider listing creation/approval, and invitation creation. OTP and invitation acceptance are API-only and use the local SMS gateway; regular self-registration, account approval/recovery APIs, and their user pages are not implemented yet. Read endpoints are still public for compatibility with the current public UI, and tenant-scoped data filtering is not implemented. This is a foundation, not a production-ready multi-tenant identity system.

## 3. Exhibition features and API

### Explainable triage

Pending requests are scored from 0 to 100 and sorted by score. The backend returns `priorityScore` and a list of reasons in `scoreBreakdown`:

- Medical need: +35.
- Children or elderly present: +25 (once if either or both apply).
- Rescue need, trapped/urgent notes, or rising-water notes: +20.
- Household size: +1 per three people, rounded up, capped at +10.
- Waiting time: +1 per full minute, capped at +20.
- The final score is capped at 100. Queue reads refresh the age component.

On Command, hover a score badge to read its explanation. Select a pending ticket and use **Recommended Team** to rank available resources by need fit and area match, then assign the suggested resource through the existing protected assignment flow.

### SMS / low-bandwidth simulator

The simulator parses a local text payload (no carrier or internet integration) in this format:

```text
RR#ZONE#PEOPLE#FLAGS#NEED
RR#GULSHAN#5#MED,KID#NEED_WATER
```

Payloads are limited to 160 characters; people count is 1–30. Flags may be `MED`, `KID`, `ELDERLY`, `TRAPPED`, or `URGENT`. Need codes are `NEED_WATER`, `NEED_RESCUE`, `NEED_MEDICAL`, `NEED_FOOD`, and `NEED_SHELTER`. The preview shows the parsed request and score before submission. The server stores submissions as `SMS_BRIDGE`, applies normal scoring, preserves the supplied UUID for offline idempotency, and emits the existing live update.

### Situation map and crisis simulation

The Command map is an illustrative, offline SVG for Sectors A–D, not a GPS or real-world flood map. Request pins reflect pending/queued tickets and their score bands; resource pins show available and assigned resources. The global flood-level selector highlights the low-lying Sectors A and D. The map refreshes with `/api/events` SSE updates.

Coordinators/Admins can run the non-destructive **Crisis Surge Simulation** from Command. It submits ten varied requests over about 15 seconds, updates the queue/map live, and reports SLA escalations when a critical surge ticket remains pending for 30 seconds. It never clears existing records.

| Endpoint | Access | Purpose |
|---|---|---|
| `GET /api/audit/verify` | Bearer session with `audit.verify` | Verify the SHA-256 activity hash chain; returns `valid`, `totalRecords`, `brokenAtId`, and `message`. |
| `GET /api/requests/{id}` | Public read endpoint | Read a single rescue ticket with refreshed triage score (`400` invalid UUID, `404` not found). |
| `POST /api/requests/{id}/complete` | Bearer session with `requests.assign` | Mark an `ASSIGNED` request as `COMPLETED` and atomically release its reserved resource back to available. |
| `GET /api/requests/{id}/recommend-resource` | Bearer session with `requests.assign` | Return the best available resource recommendation and its match reason. |
| `POST /api/sms-bridge` | Public simulator endpoint | Accept `{ "id": "<optional UUID>", "message": "RR#..." }` and create an SMS-sourced request. |
| `POST /api/demo/surge` | Bearer session with `demo.surge` | Start a crisis surge; returns current progress. |
| `GET /api/demo/surge/status` | Bearer session with `demo.surge` | Read current or most recent surge status. |

### Hash-chained activity ledger

Each audit row stores `prev_hash` and `record_hash`. SHA-256 hashes link the canonical event fields to the preceding row; existing records are included by the additive database migration. Open **Logbook** and click **Verify Ledger Integrity** for a full-chain check. A tampered field or broken link is reported as an integrity failure. This is tamper-evident logging, not a claim that the local database is impossible to modify.

### Year-round home help, providers, greetings & AI companion

**Self-registration & personal greeting:** `POST /api/register` creates a `RESIDENT` or `VOLUNTEER` account with `{ fullName, username, phone?, password, role }`, hashes the password with PBKDF2-HMAC-SHA256, rejects duplicate usernames with `409`, writes an audit-ledger entry, creates a session immediately, and returns `{ user, token, greeting }` with `Assalam-o-Alaikum, <fullName>!`. Usernames must match `[A-Za-z0-9._-]{3,32}`, passwords need at least 8 characters, and phone (optional) matches `\+?[0-9]{7,15}`. `/api/login` and `/api/me` return `displayName`, `greeting`, `urduGreeting`, `subtitle` and `urduSubtitle` based on `users.display_name` and role. `POST /api/profile/name` lets a signed-in user update their name; the banner shows it immediately and reads the greeting aloud with TTS. On the **Account** page, *Sign In* / *Create Account* tabs provide inline validation and password visibility toggles.

**Home Issue Advisor:** `POST /api/home/advise` accepts a description in English, اردو or Roman Urdu plus optional `category` (`AUTO` by default) and `language` (`auto`, `en`, `ur`, `roman_urdu`). It detects the category, picks one of 12 curated topics, applies a safety gate (`DIY_SAFE` vs `CALL_PROFESSIONAL` — sparks, gas, live wiring, sewage overflow and structural damage block DIY), returns step-by-step solution steps, parts, tools, time, prevention, a PKR parts/labour/total estimate and matching approved providers.

**Provider marketplace & bookings:** `GET /api/listings` returns approved listings (with `category` and `area` filters); `?all=true` requires `listings.approve` and `?mine=true` requires `listings.create`. `POST /api/listings` publishes a listing (`APPROVED` immediately for approvers, `PENDING` otherwise); `/api/listings/{id}/approve|suspend` is RBAC-gated. `GET/POST /api/home/requests` and `/api/home/requests/{id}/accept|complete|cancel` manage bookings. A single `ReentrantLock` plus an atomic conditional `INSERT` guarantees at most one active (`REQUESTED`/`ACCEPTED`) booking per listing, client-supplied UUIDs make retries idempotent, status transitions use compare-and-swap, and every change is written to the hash-chained ledger.

**Rahat AI & Coordinator Copilot:** `POST /api/ai/chat` supports `resident_intake` (trilingual slot extraction: sector, landmark, household size, need type, vulnerable flags; voice STT/TTS; glowing **Confirm & Send Request** gate that submits `/api/requests` once all slots are captured) and `coordinator_copilot` (requires `requests.assign`; answers about boats, urgent cases, sectors and food stock from live SQLite records). Every response returns `{ ok, reply, language, extractedSlots, missingSlots, readyToSubmit, suggestedAction, engineUsed, dataReferences, safetyLevel, solutionPlan, suggestedServices }`. `safetyLevel` is `DIY_SAFE` or `CALL_PROFESSIONAL` (rescue always calls professionals); `solutionPlan` carries `title`, `category`, `diyAllowed`, `diagnosis`, `warning`, `whatToDoNow`, `howToSolve`, `toolsAndParts`, `estimatedPkrRange`, `estimate`, `timeEstimate`, `prevention`; `suggestedServices` supplies up to four live `APPROVED` `/api/listings` entries for one-click **Book / Request Help**. When `GEMINI_API_KEY` or `OPENAI_API_KEY` is configured (see `.env.example`), the LLM path is used with the offline engine as fallback; otherwise the deterministic offline engine answers with no internet required. AI chat is rate-limited to 30 requests/minute.

**Two-way voice & language control:** Opening **✦ Rahat AI** immediately posts and speaks once (unless muted or reduced motion) the bilingual prompt *"Assalam-o-Alaikum, `<Name>`! What help do you need today — emergency flood relief, or a home issue like plumbing, electrical, or repairs?"* plus its Urdu equivalent. The AI drawer has a language selector pill (**Auto / English / اردو (Urdu) / Roman Urdu**), an explicit SpeechRecognition locale pill (**🇬🇧 en-US / 🇵🇰 ur-PK**), **Start/Stop Mic** with live interim transcript, visible recording timer and microphone level meter, **Replay Last Answer**, **Mute/Unmute**, and an animated waveform ring. STT uses `en-US` for Auto/English/Roman Urdu and `ur-PK` for Urdu (or the explicit locale toggle). TTS picks an `ur-PK`/`ur-IN` or `en-US`/`en-GB` browser voice (`rate 0.95`, `pitch 1.0`), with an optional server neural hook `POST /api/tts` (`ELEVENLABS_API_KEY` or `OPENAI_API_KEY`) that returns JSON `audioBase64` or gracefully falls back to browser speech synthesis. Urdu replies render with `dir="rtl"` and the local Noto Nastaliq Urdu `@font-face`. Animations respect `prefers-reduced-motion` and the **Reduce motion** toggle.

**Training dataset & classifier:** [ai_training/](ai_training) contains `rahat_dataset.jsonl` (47 labelled English / اردو / Roman Urdu / mixed examples covering flood rescue, medical, food, shelter and home-repair intents, `DIY_SAFE` vs `CALL_PROFESSIONAL`, PKR estimates and slot tuples), `train_intent_classifier.py` (TF-IDF + LogisticRegression with an 80/20 split, accuracy and classification report, saving `models/rahat_classifier.joblib`), and `README_TRAINING.md` (dataset expansion and OpenAI/Gemini SFT export). Train locally with:

```powershell
python -m pip install scikit-learn joblib
python ai_training/train_intent_classifier.py
```

The browser UI runs the same offline trilingual rules without needing the trained model at runtime.

## 4. How to use every feature (page by page)

| Page (left rail) | What it does | How to use it |
|---|---|---|
| **Home** | Focused landing page | Read the safety notice, use the hero actions (**I need help now**, **Track my request**, **Speak to Rahat AI**), and scroll through the animated 5-chapter story that links to relief and year-round home help. |
| **Resident** | Create a rescue ticket | Enter a landmark, household size, area, need and vulnerability flags. The priority preview explains the backend triage factors. Submit to get a UUID ticket. If offline (or the server is unreachable), the ticket is saved in the browser outbox. |
| **Tracker** | Waybill-style ticket status | Shows the latest ticket from this browser (persisted in `localStorage`) with Received → Assigned → En route → Completed steps, assigned team, and its priority/status. |
| **Command** | Coordinator dispatch desk | Review the explainable score-sorted queue (hover a badge for reasons), including `EXPIRED` and `REJECTED` filters. Select a pending request and resource, or choose **Recommended Team** for an area/need-ranked suggestion and one-click assignment. Mark `ASSIGNED` tickets **Complete** to release the team back to available. Use the SVG map, flood selector, SMS field-intake parser and authorized **Run Crisis Surge** drill. **Go Offline** / **Sync Outbox** demonstrates UUID-idempotent sync; **Export CSV** downloads the request ledger. |
| **Relief** | Food/relief board | Shows donations and remaining boxes. **Claim 5** calls the backend, which checks stock atomically so two charities cannot over-claim. |
| **Home help & brands** | Year-round daily-life desk | Describe any electrical/plumbing/sanitary/appliance/civil/cleaning problem (type, quick example, or voice) and click **Get safe solution plan**. Review the safety banner, step-by-step plan, parts/tools and PKR estimate, then book an approved provider from the matched list or the filterable directory. Track your bookings and cancel active ones. |
| **Provider portal** | Service-provider & approval desk | Sign in as a provider to publish a service listing and accept/complete/cancel incoming bookings. Sign in as coordinator/admin to see the **Approval Queue**, approve or suspend pending listings, and manage bookings. |
| **Logbook** | Tamper-evident audit trail | Refresh to see backend audit events: requests, assignments, claims, listing/booking changes, login/logout, resource and donation creation. Coordinator/Admins can click **Verify Ledger Integrity** to validate the full hash chain. |
| **How to use** | In-app guide | Accordion answers for residents, volunteers, providers and coordinators. |
| **Sign in / account** | Sign in / create account / roles | Use **Sign In** for a starter account or **Create Account** to self-register as Resident or Volunteer with inline validation and instant greeting; the banner calls you by name and speaks the greeting aloud. **Edit my name** updates the greeting. **Sign out** clears the session. Session permissions and the optional external backend URL are tucked under **Session & connection settings (advanced)**. |

Top-strip controls stay minimal for residents: **✦ Rahat AI** (bilingual name-based opening prompt, trilingual voice/text intake with language pill, `en-US`/`ur-PK` STT toggle, recording timer & level meter, waveform ring, interim transcript, safety-first solution plan, live Suggested Services cards with one-click **Book / Request Help**, replay/mute, slot chips and a glowing **Confirm & Send Request** button), English/اردو language toggle, online/offline indicator, and the account button. Signed-in desk staff additionally see **▤ Copilot** (grounded coordinator desk answers), **Voice Cmd** and the **severity selector** (Calm → Watch → Warning → Emergency, which updates the tide gauge and schematic map). The left rail keeps the **Reduce motion** switch; `Ctrl/Cmd + K` opens the command palette and `Ctrl/Cmd + G` jumps to Command for authorized staff.

## 5. Presentation script for your teacher / evaluator

### 60-second AI-first spotlight: Sign Up → Greeting → Urdu/English Voice AI

1. **(0–15 s) Sign up** — Open **Account**, click **Create Account**, enter full name *Ayesha Khan*, username *ayesha_2026*, phone *+923001234567*, password (8+ chars), role **Volunteer**, and click **Create account**. Point out inline validation, PBKDF2 hashing and the audit-ledger entry.
2. **(15–25 s) Greeting** — The welcome banner appears instantly: **Assalam-o-Alaikum, Ayesha Khan!** and speaks the name-based greeting aloud (with role-specific help). Show the user pill and session token.
3. **(25–45 s) Urdu voice** — Open **✦ Rahat AI**, choose **🇵🇰 اردو** on the language pill, click **🎙 Start Mic** (or click the Urdu prompt chip *سیکٹر بی · مدد*), and show the live interim transcript, RTL reply, waveform ring, extracted slots (*Sector B · 3 · RESCUE*), and **AI Local Trained** pill; press **↺ Replay**.
4. **(45–60 s) English voice & safety** — Switch to **🇬🇧 English**, say/type *"Sector A, near the school, 4 people need food and water"*, show the extracted slots plus glowing **Confirm & Send Request**, then toggle **🔇 Mute** and **Reduce motion**.

Full walkthrough:

1. **Problem (20 s)** — On Chart, explain that floods disrupt communications and that uncoordinated reports cause duplicate dispatches and missed households.
2. **Resident + SMS (35 s)** — Show the triage factors, then preview and submit `RR#GULSHAN#5#MED,KID#NEED_WATER` in the simulator.
3. **Live surge (55 s)** — Sign in as `coord/coord123`; start **Run Crisis Surge** and point out that existing data is retained. While requests arrive, show queue scores, the live map, and flood-level highlighting.
4. **Recommendation + ledger (40 s)** — Select a pending ticket, click **Recommended Team**, then open Logbook and verify the hash chain.
5. **Offline/safety (25 s)** — Briefly show the offline outbox and explain UUID idempotency, atomic resource reservations, and the non-GPS schematic map.
6. **Year-round home help (60 s)** — Sign in as `admin/admin123` to show the name-based greeting (`Assalam-o-Alaikum, Ayesha Khan!`). On **Home help & brands**, pick *Leaking kitchen tap* (or type Urdu / Roman Urdu): show the `DIY_SAFE` banner, 5 steps, PKR 2,480 – 6,880 estimate and matched providers; then try *Sparking exposed wire* to show `CALL_PROFESSIONAL` blocking DIY. Book a provider, then sign in as that provider on **Provider portal** to Accept → Complete the job. Sign in as `admin` to approve a `PENDING` listing.
7. **Rahat AI & Copilot (35 s)** — Open **✦ Rahat AI**, use the trilingual quick prompt, point to extracted slots and press **Confirm & Send Request**; open **▤ Copilot** as `coord/coord123` and ask about boats or urgent cases.

Optional if time permits: show the resident tracker and relief claim flow.

### Complete flow for each role (end to end)

Each block is a self-contained walkthrough. Sign in from **Account** with the starter account, watch the left rail change to that role's pages, then follow the steps. This is the "who can do what" proof an evaluator usually asks for.

**Guest / Resident — request and track help (no staff pages visible)**
1. From the left rail, note only *Get help* (Home, Request help, Track request, Home help & brands) and *More* (How to use, Sign in / account) appear — no dispatch desk or display-settings page.
2. **Request help** → enter a landmark, household size, area, need and vulnerability flags; read the priority preview; submit to get a UUID ticket.
3. **Track request** → see the waybill status (Received → Assigned → En route → Completed).
4. Optionally **Create Account** on **Account** to self-register as Resident/Volunteer and receive the name greeting.

**Donor — pledge supplies**
1. Sign in as a donor and confirm the **Food & supplies** page now appears (previously hidden).
2. Watch the local inventory, remaining boxes and expiry/cold-chain status. The **Claim 5** button stays disabled (view-only) because a donor cannot claim.
3. The `donations.create` API is available to this role for recording a donation from an integration.

**Volunteer — availability and runs**
1. Sign in as `volunteer/vol123`; the nav matches the Guest pages (volunteers have no staff desk).
2. The role exposes `volunteer.availability.update` and `volunteer.runs.read/update` to the API, so a volunteer's assigned runs and availability can be read/updated by a field app.

**Shelter manager — claim stock**
1. Sign in as a shelter manager; **Food & supplies** appears.
2. Pick a donation with enough remaining boxes and click **Claim 5** — the server checks stock atomically so two shelters can never over-claim the same batch.

**Provider — publish services and take bookings**
1. Sign in as `plumber/plumber123`; confirm the **Provider portal** appears (and the dispatch desk does not).
2. Publish a listing (starts `PENDING` for approval) and accept → complete an incoming home booking. Each status change uses compare-and-swap and is written to the ledger.

**Coordinator — run the response desk (all staff pages)**
1. Sign in as `coord/coord123`; all four staff pages now appear: **Dispatch requests**, **Food & supplies**, **Activity record**, **Provider portal**.
2. **Dispatch requests**: read the explainable score-sorted queue, select a pending ticket, use **Recommended Team**, assign a resource, then mark it **Complete** to release the team.
3. Use the **SMS / field-intake** parser, the schematic map, **Go Offline** / **Sync Outbox** (UUID idempotency) and **Export CSV**.
4. **Provider portal**: approve/suspend pending listings in the **Approval Queue**.
5. **Activity record**: click **Verify Ledger Integrity** to validate the SHA-256 hash chain. Optionally run the **Crisis Surge** drill.

**Auditor — read-only assurance**
1. Sign in as an auditor; only the **Activity record** appears among the staff pages (no dispatch, no claims).
2. Verify the hash chain and read requests/resources/donations read-only; the write buttons (assign/claim/verify-surge) remain unavailable.

**Agency admin / Admin / Super admin — full desk**
1. Sign in as `admin/admin123`; every page appears, including the **Approval Queue** and the **Crisis Surge** drill.
2. Admin/agency-admin also hold user/invitation/shelter administration and reports; super-admin additionally holds tenant management.

### What to emphasize when you explain

- **Two lines of defence.** The nav hides what you can't use *and* the Java API independently rejects the call — hiding is convenience, the server check is the real gate. Point at `RolePermissions` as the single source of truth.
- **Least privilege.** A resident, donor and provider each see a different, smaller menu; the staff desks only appear once you sign in as staff and the page reloads its navigation from the returned `permissions` array.
- **Explainability.** Triage scores show their factors; the ledger is tamper-evident; assignments are atomic. Mention these as the graded CS concepts behind the UI.
- **Graceful behaviour.** Sign out while on a staff page and the UI returns to Home automatically; direct/programmatic navigation to a forbidden page is blocked in the UI, and the API rejects unauthorized calls.

Live browser tip: keep the Logbook open in one tab while you click in another — SSE pushes updates automatically.

## 6. Where the graded SCD logic lives (Java)

| Concept | Class / package |
|---|---|
| Immutable records & exceptions | `com.rahatrelay.model`, `com.rahatrelay.exception` |
| Generics: `Repository<T>`, `Result<T>`, `EventBus<E>`, `Matcher<T>` | `com.rahatrelay.generic` |
| Hand-written ADTs: `MinHeapPriorityQueue`, `LinkedQueue`, `RoadGraph` (Dijkstra) | `com.rahatrelay.adt` |
| Interfaces + fakes: `Clock`, `NetworkStatus`, `SmsGateway`, `GpsProvider`, `FakeClock`, `FakeNetwork`, `FakeSmsGateway`, `FakeGpsProvider`, `InMemoryRepository` | `com.rahatrelay.concurrent`, `com.rahatrelay.fake` |
| Request/resource `ReentrantLock` + `tryLock` + atomic conditional SQL update | `service/AssignmentService`, `service/FoodClaimService` |
| Hand-written producer–consumer queue (`synchronized`/`wait`/`notifyAll`) | `concurrent/ProducerConsumerQueue` |
| Offline sync with UUID idempotency | `sync/OfflineSyncService` |
| Thread supervision, deadlock & unsafe simulators | `concurrent/ThreadSupervisor`, `DeadlockSimulator`, `UnsafeAssignmentSimulator` |
| SQLite repositories, services, PBKDF2 auth | `repository`, `service`, `web/ApiServer` |
| Name greeting, trilingual Home Advisor, atomic home booking | `service/GreetingService`, `service/HomeAdvisorService`, `service/HomeBookingService` |
| Trilingual AI intake & grounded copilot | `service/RahatAiService`, `service/CoordinatorCopilotService` |
| HTTP server, JSON REST API, SSE, static serving | `web/ApiServer`, `web/Main` |
| Concurrency proofs | `AssignmentStressTest`, `FoodClaimStressTest`, `ApiServerConcurrencyTest`, `ConcurrencyRaceRegressionTest` |

## 7. Verification status (actually run)

- `mvn test` → **116 tests, 0 failures, 0 errors** (BUILD SUCCESS).
- `mvn package` → BUILD SUCCESS.
- `node --check` on `frontend/src/voice.js` and `api/_lib/*.js` → OK.
- `npm test` → **25 tests, 0 failures** (frontend domain rules + Vercel serverless DB/API lifecycle on both `node:sqlite` and `sql.js` + dual-mode parity + `/api/register` tests).
- `npm run build` → built the app into `src/main/resources/web` cleanly, then served on **port 8080** as a smoke test (UI `/` → `200`, `/api/requests` → `200`).
- `python -m py_compile ai_training/train_intent_classifier.py` → OK; dataset JSONL validated (47 records, 9 intents). Training execution requires `scikit-learn` + `joblib` compatible with your Python version (see [ai_training/README_TRAINING.md](ai_training/README_TRAINING.md)).

### Honest notes
- The zone map is schematic and the SMS field-intake parser does not contact a mobile carrier; both are deliberately local-only.
- The Home Advisor is a curated offline rule-based guide (12 topics) with a safety gate; it is not a medical or licensed-engineering diagnosis, and dangerous faults are always redirected to a qualified professional.
- Online LLM replies are optional; without `GEMINI_API_KEY` / `OPENAI_API_KEY`, Rahat AI and the Copilot run entirely offline from local rules and live SQLite records.
- Auth sessions are stored as hashes in SQLite; passwords are persisted as PBKDF2 hashes. The starter accounts and the offline `demoCode` echo are for local/training use — change or disable them before any public deployment.
- The severity gauge, offline toggle, request form and theme are interactive browser-side controls; assignment, food-claim, and home-booking safety are enforced server-side in Java (and mirrored in the Vercel serverless handler).
