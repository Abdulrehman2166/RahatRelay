# RahatRelay — Tide Ledger

RahatRelay is an **offline-first flood rescue and relief coordination desk**. It is a web application: a thin browser client talks to a Java 21 HTTP server backed by SQLite. All graded SCD logic (ADTs, generics, concurrency, locking, sync, services) stays in Java.

> The old `web/` folder is a static localStorage prototype kept **for reference only**. The real app is served by Java from `src/main/resources/web`.

## 1. The real-life problem it solves

During a flood, phone networks fail, roads wash out, and requests arrive by call, WhatsApp and word of mouth. Without one shared desk:

- the same boat/team is dispatched twice,
- vulnerable households are missed,
- nobody can explain who got help first.

RahatRelay provides one local command desk where residents receive a tracked ticket, coordinators see an explainable priority queue, boats are reserved safely, food stock cannot be oversold, and every action is written to an immutable audit log. Requests queued offline are synced later without creating duplicates.

## 2. Run the project

Requirements: JDK 21+, Maven (the build was verified with the Maven bundled in NetBeans 22), and `sqlite-jdbc` in your local repo (Maven fetches it).

```powershell
# Build and run tests
& "C:\Program Files\NetBeans-22\netbeans\java\maven\bin\mvn.cmd" test

# Package (skipping tests is fine after they pass)
& "C:\Program Files\NetBeans-22\netbeans\java\maven\bin\mvn.cmd" -DskipTests package

# Start the server (port 8080)
java -cp "target/classes;$env:USERPROFILE\.m2\repository\org\xerial\sqlite-jdbc\3.49.1.0\sqlite-jdbc-3.49.1.0.jar" com.rahatrelay.web.Main 8080
```

Open **http://localhost:8080**. The API lives under `/api`; live updates use SSE at `/api/events`.

### Demo accounts (seeded on startup)

| Username | Password | Role | Can do |
|---|---|---|---|
| `admin` | `admin123` | ADMIN | everything |
| `coord` | `coord123` | COORDINATOR | assign resources, manage operations, claim supplies |
| `volunteer` | `vol123` | VOLUNTEER | volunteer identity |

Requests can be submitted as a guest; signing in only affects privileged actions. Passwords are stored as salted PBKDF2 hashes. Sessions are in memory, so restart clears them.

## 3. How to use every feature (page by page)

| Page (left rail) | What it does | How to use it |
|---|---|---|
| **Chart (home)** | Landing page + live mission snapshot | Read the problem/solution and the 4-step flow. Watch the KPI tiles, tide gauge and activity feed update live. `Load Demo Scenario` inserts two realistic requests. `Submit Request Ticket` / `Open Command Table` jump to those pages. |
| **Resident** | Create a rescue ticket | Enter a landmark, household size, area, need and vulnerability flags. The **priority preview** updates instantly with the reasons (medical +100, children +25, elderly +25, household ×2). Submit to get a UUID ticket. If offline (or the server is unreachable), the ticket is saved in the browser outbox. |
| **Tracker** | Waybill-style ticket status | Shows the latest ticket from this browser with Received → Assigned → En route → Completed steps and its priority/status. |
| **Command** | Coordinator dispatch desk | Review the sorted priority queue (filter by status). Select a pending request + an available resource, then **Assign Selected**. Use **Go Offline** / **Sync Outbox** to demonstrate the offline flow, **Export CSV** for the request ledger. KPIs show totals, pending, assigned, completed and outbox size. |
| **Relief** | Food/relief board | Shows donations and remaining boxes. **Claim 5** calls the backend, which checks stock atomically so two charities cannot over-claim. |
| **Logbook** | Immutable audit trail | Refresh to see backend audit events: requests, assignments, claims, login/logout, resource and donation creation. |
| **Style Guide** | Design system | Shows local `@font-face` status (LOADED or FALLBACK per font), type samples, tide buttons, stamps, waybills and the sluice toggle. |
| **How to Use** | In-app guide | Same usage steps + evaluator script as this README. |
| **Account** | Sign in / roles | Sign in with a demo account; your username becomes the assignment actor and your permissions are displayed. **Sign out** clears the session. |

Global controls in the top strip: **severity selector** (CALM → WATCH → WARNING → EMERGENCY changes the tide gauge and theme), **EN / اردو** language toggle, user pill, and sign-in. The left rail also has **Reduce motion** and a live font-status line. `Ctrl/Cmd + G` jumps to Command.

## 4. Three-minute demo script for sir / evaluator

1. **Problem (20 s)** — On the Chart landing page, explain that floods break networks and that calls/WhatsApp cause duplicate dispatches and missed people. Point at the 4-step "From rising water to a logged rescue" flow.
2. **Resident (40 s)** — Open Resident, tick *Medical emergency* + *Children present*, show the explainable score changing, submit. Show the UUID ticket.
3. **Tracker (20 s)** — Show the waybill and status steps.
4. **Command (50 s)** — Sign in as `coord/coord123`, assign a boat to the pending request, switch to Logbook and show the new audit entry.
5. **Relief (30 s)** — Claim 5 boxes from a donation; explain that a per-donation lock + atomic SQL condition prevents overselling.
6. **Offline (30 s)** — Click *Go Offline*, submit another ticket (it goes to the outbox), click *Go Online* → *Sync Outbox*; point out that duplicate UUIDs are rejected.
7. **Backend proof (30 s)** — Show `mvn test`: 26 tests, 0 failures. Mention the stress tests (one resource per request, exactly one boat winner, no food oversell), the hand-written ADTs, the `wait/notifyAll` queue, deadlock/unsafe simulators, and the API-level concurrency test.

Live browser tip: keep the Logbook open in one tab while you click in another — SSE pushes updates automatically.

## 5. Where the graded SCD logic lives (Java)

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

## 6. Verification status (actually run)

- `mvn test` → **26 tests, 0 failures, 0 errors** (BUILD SUCCESS).
- `node --check src/main/resources/web/app.js` → OK.
- `mvn -DskipTests package` → BUILD SUCCESS.
- Live server smoke test → landing page content served, `/api/health` OK, `coord` login returns a session token and `/api/me` returns role + permissions.

### Honest notes
- Local font binaries are **not bundled**; the UI deliberately falls back unless the woff2/ttf files listed in `src/main/resources/web/fonts/README.md` are added. The Style Guide shows LOADED vs FALLBACK for each font.
- Auth sessions are in memory (restart clears them); passwords are persisted as PBKDF2 hashes in SQLite.
- The severity gauge, offline toggle, request form and theme are interactive browser-side demos; assignment and food-claim safety are enforced server-side in Java.
