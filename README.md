# RahatRelay — Tide Ledger

RahatRelay is an **offline-first flood rescue and relief coordination desk**. It is a web application: a thin browser client talks to a Java 21 HTTP server backed by SQLite. All graded SCD logic (ADTs, generics, concurrency, locking, sync, services) stays in Java.

The refreshed interface follows a calm, futuristic flood-atlas direction. Its implementation and assets are original; the design process was informed by [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0).

> The old `web/` folder is a static localStorage prototype kept **for reference only**. The real app is served by Java from `src/main/resources/web`.

## 1. The real-life problem it solves

During a flood, phone networks fail, roads wash out, and requests arrive by call, WhatsApp and word of mouth. Without one shared desk:

- the same boat/team is dispatched twice,
- vulnerable households are missed,
- nobody can explain who got help first.

RahatRelay provides one local command desk where residents receive a tracked ticket, coordinators see an explainable priority queue, boats are reserved safely, food stock cannot be oversold, and every action is written to a tamper-evident hash-chained activity ledger. Requests queued offline are synced later without creating duplicates.

## 2. Run the project

Requirements: JDK 21+ and Maven. Maven fetches `sqlite-jdbc` and the test dependencies.

```powershell
# Build and run tests
mvn test

# Package
mvn package

# Start the server (port 8080)
java -cp "target/classes;$env:USERPROFILE\.m2\repository\org\xerial\sqlite-jdbc\3.49.1.0\sqlite-jdbc-3.49.1.0.jar" com.rahatrelay.web.Main 8080
```

Open **http://localhost:8080**. The API lives under `/api`; live updates use SSE at `/api/events`.

### React UI preview

The React/Vite interface is available as a side-by-side preview while its behavior is reviewed; it does not yet replace the Java-served page. Keep the Java server running on port 8080, then use a second terminal:

```powershell
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**. Vite proxies `/api` and `/api/events` to the local Java server. Build the static preview with `npm run build` (output: `frontend/dist`) and run its focused logic tests with `npm test`. The frontend toolchain requires Node.js `^20.19.0 || >=22.12.0`; Maven commands and Java startup remain unchanged during this preview phase.

The preview uses React, Animate UI's Base UI accordion primitive, and locally bundled Motion/Framer Motion animations. VengeanceUI-style animated navigation and Uiverse-style interaction cues are implemented as local adaptations rather than remote imports. ForgeUI targets Vue and UI Lora targets React Native/Expo, so they are not browser-React dependencies. The Animate UI license notice is included in the static build.

### Vercel deployment & database connection

When deployed on Vercel, [vercel.json](vercel.json) builds `frontend/dist` and routes all `/api/*` requests to the serverless handler in [api/index.js](api/index.js), which auto-selects a database driver in this priority order:

1. **External Java backend proxy** (`RAHATRELAY_BACKEND_URL`): forwards `/api/*` directly to your hosted Java 21 server (`Dockerfile` included; `Main.java` reads `PORT`, `HOST`, and `DB_PATH`).
2. **PostgreSQL (permanent cloud DB)** (`DATABASE_URL`, `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING`, or `NEON_DATABASE_URL`): connects via `pg` (Neon, Supabase, Vercel Postgres) with schema auto-creation, seeding, transactional assignment/claims, and advisory-locked audit hash chaining.
3. **Turso / libSQL (permanent cloud SQLite)** (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`): connects via the libSQL HTTPS pipeline API.
4. **Automatic SQLite fallback (zero-config)**: uses `node:sqlite` or bundled inline `sql.js` WebAssembly (`/tmp/rahatrelay.db` on Vercel, or `RAHATRELAY_DB_PATH` locally). Note that `/tmp` on Vercel is ephemeral across cold starts unless you attach Postgres or Turso in Vercel Project → Settings → Environment Variables.

You can also inspect the live connected driver and persistence status in the UI under **Team account → Connected storage backend**, or override the backend URL in-browser if hosting the Java server separately.

### Demo accounts (seeded on startup)

| Username | Password | Role | Can do |
|---|---|---|---|
| `admin` | `admin123` | ADMIN | everything |
| `coord` | `coord123` | COORDINATOR | assign resources, manage operations, claim supplies |
| `volunteer` | `vol123` | VOLUNTEER | volunteer identity |

Requests can be submitted as a guest; signing in enables privileged actions. Passwords are stored as salted PBKDF2 hashes. Session tokens are stored as hashes in SQLite, so sessions can survive a server restart until they expire or are revoked.

### Identity and permission matrix

The Java `RolePermissions` policy is the server-side source of truth for role capabilities. The browser may use these permissions to hide or disable controls, but API checks remain authoritative. Coordinator/Admin permissions also gate ledger verification and the crisis simulation.

| Role | Current policy capabilities |
|---|---|
| Guest | Public demo request submission and existing public read endpoints; no authenticated permissions |
| RESIDENT | Read/create requests, read resources/donations, manage own profile |
| VOLUNTEER | Resident basics, update availability, read/update assigned runs |
| DONOR | Read/create donations, read resources/requests, manage own profile |
| SHELTER_MANAGER | Read requests/resources/donations, manage shelter/claims, own profile |
| COORDINATOR | Read/create/assign requests, manage resources/donations, claim food, read audit/shelters |
| AGENCY_ADMIN | Coordinator capabilities plus scoped user/invitation/shelter administration and reports |
| SUPER_ADMIN | All defined permissions, including tenant management |
| AUDITOR | Read-only requests/resources/donations, audit and reports |
| ADMIN | Legacy local demo role retaining all permissions for compatibility |

`AccountStatus` defines `ACTIVE`, `PENDING_APPROVAL`, `SUSPENDED`, `DEACTIVATED`, and `LOCKED`. Five consecutive invalid passwords lock an active account. Existing demo accounts are active. Current implementation persists hashed session tokens in SQLite with an eight-hour sliding expiry.

Identity APIs currently available:

- `POST /api/auth/otp/request` with `phone` and `purpose` (`REGISTRATION`, `SIGN_IN`, `PASSWORD_RESET`, or `INVITATION`). The fake SMS gateway is used; responses include `demoCode` for local demonstration only.
- `POST /api/auth/otp/verify` with `challengeId`, `code`, and optionally the expected `phone`/`purpose`.
- `POST /api/invites` with a bearer session and `role` (`COORDINATOR` or `SHELTER_MANAGER`); `AGENCY_ADMIN` or the legacy demo `ADMIN` can issue a single-use token.
- `POST /api/invites/accept` with invitation token, verified phone, OTP challenge/code, username, and a 12-character-minimum password.
- `POST /api/admin/users/status` with a bearer session, target `username`, `status`, and required `reason` for suspension/deactivation; only authorized admins can perform valid state transitions.

### Identity foundation implementation status

Versioned, additive SQLite migrations preserve the original demo tables and rows while adding organization/district columns, session/OTP/invitation storage, and audit metadata. The permission policy currently protects resource management, donations management/claims, assignments, and invitation creation. OTP and invitation acceptance are API-only and use the fake SMS gateway; regular self-registration, account approval/recovery APIs, and their user pages are not implemented yet. Read endpoints are still public for compatibility with the current demo UI, and tenant-scoped data filtering is not implemented. This is a prototype foundation, not a production-ready multi-tenant identity system.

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

The Command map is an illustrative, offline SVG for Sectors A–D, not a GPS or real-world flood map. Request pins reflect pending/queued tickets and their score bands; resource pins show available and assigned resources. The global flood-level selector highlights the demo's low-lying Sectors A and D. The map refreshes with `/api/events` SSE updates.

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

## 4. How to use every feature (page by page)

| Page (left rail) | What it does | How to use it |
|---|---|---|
| **Chart (home)** | Landing page + live mission snapshot | Read the problem/solution and the 4-step flow. Watch the KPI tiles, tide gauge and activity feed update live. `Load Demo Scenario` inserts sample requests. `Submit Request Ticket` / `Open Command Table` jump to those pages. |
| **Resident** | Create a rescue ticket | Enter a landmark, household size, area, need and vulnerability flags. The priority preview explains the backend triage factors. Submit to get a UUID ticket. If offline (or the server is unreachable), the ticket is saved in the browser outbox. |
| **Tracker** | Waybill-style ticket status | Shows the latest ticket from this browser (persisted in `localStorage`) with Received → Assigned → En route → Completed steps, assigned team, and its priority/status. |
| **Command** | Coordinator dispatch desk | Review the explainable score-sorted queue (hover a badge for reasons), including `EXPIRED` and `REJECTED` filters. Select a pending request and resource, or choose **Recommended Team** for an area/need-ranked suggestion and one-click assignment. Mark `ASSIGNED` tickets **Complete** to release the team back to available. Use the SVG map, flood selector, SMS simulator and authorized **Run Crisis Surge** demo. **Go Offline** / **Sync Outbox** demonstrates UUID-idempotent sync; **Export CSV** downloads the request ledger. |
| **Relief** | Food/relief board | Shows donations and remaining boxes. **Claim 5** calls the backend, which checks stock atomically so two charities cannot over-claim. |
| **Logbook** | Tamper-evident audit trail | Refresh to see backend audit events: requests, assignments, claims, login/logout, resource and donation creation. Coordinator/Admins can click **Verify Ledger Integrity** to validate the full hash chain. |
| **Style Guide** | Design system | Shows local `@font-face` status (LOADED or FALLBACK per font), type samples, tide buttons, stamps, waybills and the sluice toggle. |
| **How to Use** | In-app guide | Same usage steps + evaluator script as this README. |
| **Account** | Sign in / roles | Sign in with a demo account; your username becomes the assignment actor and your permissions are displayed. **Sign out** clears the session. |

Global controls in the top strip: **severity selector** (Calm → Watch → Warning → Emergency updates the tide gauge and highlights the schematic map), user pill, and sign-in. The left rail also has **Reduce motion** and a live font-status line. `Ctrl/Cmd + G` jumps to Command.

## 5. Three-minute demo script for sir / evaluator

1. **Problem (20 s)** — On Chart, explain that floods disrupt communications and that uncoordinated reports cause duplicate dispatches and missed households.
2. **Resident + SMS (35 s)** — Show the triage factors, then preview and submit `RR#GULSHAN#5#MED,KID#NEED_WATER` in the simulator.
3. **Live surge (55 s)** — Sign in as `coord/coord123`; start **Run Crisis Surge** and point out that existing data is retained. While requests arrive, show queue scores, the live map, and flood-level highlighting.
4. **Recommendation + ledger (40 s)** — Select a pending ticket, click **Recommended Team**, then open Logbook and verify the hash chain.
5. **Offline/safety (25 s)** — Briefly show the offline outbox and explain UUID idempotency, atomic resource reservations, and the non-GPS schematic map.

Optional if time permits: show the resident tracker and relief claim flow.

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
| HTTP server, JSON REST API, SSE, static serving | `web/ApiServer`, `web/Main` |
| Concurrency proofs | `AssignmentStressTest`, `FoodClaimStressTest`, `ApiServerConcurrencyTest` |

## 7. Verification status (actually run)

- `mvn test` → **56 tests, 0 failures, 0 errors** (BUILD SUCCESS).
- `node --check src/main/resources/web/app.js` → OK.
- `npm test` → **7 tests, 0 failures** (pass — covers frontend domain rules + Vercel serverless DB/API lifecycle on both `node:sqlite` and `sql.js`).
- `npm run build` → built `frontend/dist` cleanly.

### Honest notes
- The zone map is schematic and the SMS simulator does not contact a mobile carrier; both are deliberately local-only.
- Auth sessions are stored as hashes in SQLite; passwords are persisted as PBKDF2 hashes.
- The severity gauge, offline toggle, request form and theme are interactive browser-side demos; assignment and food-claim safety are enforced server-side in Java.
