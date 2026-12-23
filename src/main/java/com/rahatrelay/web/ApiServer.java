package com.rahatrelay.web;

import com.rahatrelay.exception.AssignmentConflictException;
import com.rahatrelay.exception.DuplicateRequestException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.*;
import com.rahatrelay.repository.*;
import com.rahatrelay.service.*;
import com.rahatrelay.fake.FakeSmsGateway;
import com.rahatrelay.sync.OfflineSyncService;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.*;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;
import java.util.logging.Level;
import java.util.logging.Logger;

/** JDK HTTP server: static files + JSON API + SSE + simple session auth. */
public class ApiServer {
    private static final Logger LOGGER = Logger.getLogger(ApiServer.class.getName());
    private final HttpServer server;
    private final java.util.concurrent.ExecutorService executor;
    private final Database db;
    private final SqliteRequestRepository requestRepo;
    private final SqliteResourceRepository resourceRepo;
    private final SqliteDonationRepository donationRepo;
    private final SqliteAuditRepository auditRepo;
    private final SqliteUserRepository userRepo;
    private final SqliteSessionRepository sessionRepo;
    private final RequestService requestService;
    private final AssignmentService assignmentService;
    private final FoodClaimService foodClaimService;
    private final AuditService auditService;
    private final AuthService authService;
    private final OtpService otpService;
    private final InvitationService invitationService;
    private final AccountLifecycleService accountLifecycleService;
    private final OfflineSyncService offlineSyncService;
    private final AutoMatchService autoMatchService;
    private final SmsBridgeParser smsBridgeParser;
    private final CrisisSurgeService crisisSurgeService;
    private final ExpiryService expiryService;
    private final FloodRoutingService floodRoutingService;
    private final Clock clock;
    private final EventBus<String> events;
    private final SseHub sse = new SseHub();
    private final String dbPath;
    private static final java.time.Duration SESSION_LIFETIME = java.time.Duration.ofHours(8);

    public ApiServer(int port, Database db) throws IOException {
        this("127.0.0.1", port, db, "rahatrelay.db");
    }

    public ApiServer(String host, int port, Database db, String dbPath) throws IOException {
        this(host, port, db, dbPath, new SystemClock());
    }

    public ApiServer(String host, int port, Database db, String dbPath, Clock clock) throws IOException {
        this.db = db;
        this.dbPath = (dbPath == null || dbPath.isBlank()) ? "rahatrelay.db" : dbPath;
        this.clock = clock != null ? clock : new SystemClock();
        this.requestRepo = new SqliteRequestRepository(db);
        this.resourceRepo = new SqliteResourceRepository(db);
        this.donationRepo = new SqliteDonationRepository(db);
        this.auditRepo = new SqliteAuditRepository(db);
        this.userRepo = new SqliteUserRepository(db);
        this.sessionRepo = new SqliteSessionRepository(db);

        this.events = new EventBus<>();
        this.auditService = new AuditService(auditRepo, this.clock);
        this.requestService = new RequestService(requestRepo, this.clock, new SimpleNetworkStatus(true), auditService, events);
        this.assignmentService = new AssignmentService(requestRepo, resourceRepo, auditService, events);
        this.foodClaimService = new FoodClaimService(donationRepo, auditService, events, this.clock);
        this.expiryService = new ExpiryService(donationRepo, requestRepo, this.clock, auditService, events);
        this.floodRoutingService = new FloodRoutingService();
        this.authService = new AuthService(userRepo, new PasswordHasher());
        this.otpService = new OtpService(
                new SqliteOtpChallengeRepository(db),
                new FakeSmsGateway(),
                this.clock,
                new PasswordHasher()
        );
        this.invitationService = new InvitationService(
                new SqliteInvitationRepository(db),
                new PasswordHasher()
        );
        this.accountLifecycleService = new AccountLifecycleService(userRepo, auditService);
        this.offlineSyncService = new OfflineSyncService(requestRepo, new SimpleNetworkStatus(true), auditService);
        this.autoMatchService = new AutoMatchService();
        this.smsBridgeParser = new SmsBridgeParser();
        this.crisisSurgeService = new CrisisSurgeService(requestService, auditService, events, this.clock);

        events.subscribe(msg -> sse.broadcast("update", JsonUtil.obj(Map.of("message", msg, "at", Instant.now().toString()))));

        server = HttpServer.create(new InetSocketAddress((host == null || host.isBlank()) ? "127.0.0.1" : host, port), 0);
        executor = java.util.concurrent.Executors.newCachedThreadPool();
        server.setExecutor(executor);
        server.createContext("/api/health", this::health);
        server.createContext("/api/requests", this::requests);
        server.createContext("/api/sms-bridge", this::smsBridge);
        server.createContext("/api/demo/surge", this::demoSurge);
        server.createContext("/api/routes/shortest", this::shortestRoute);
        server.createContext("/api/resources", this::resources);
        server.createContext("/api/donations", this::donations);
        server.createContext("/api/assign", this::assign);
        server.createContext("/api/claim-food", this::claimFood);
        server.createContext("/api/audit", this::audit);
        server.createContext("/api/login", this::login);
        server.createContext("/api/auth/otp/request", this::requestOtp);
        server.createContext("/api/auth/otp/verify", this::verifyOtp);
        server.createContext("/api/invites", this::invites);
        server.createContext("/api/invites/accept", this::acceptInvite);
        server.createContext("/api/admin/users/status", this::updateAccountStatus);
        server.createContext("/api/logout", this::logout);
        server.createContext("/api/me", this::me);
        server.createContext("/api/events", this::eventsEndpoint);
        server.createContext("/", this::staticFile);
    }

    public void start() { server.start(); }
    public void stop() {
        sse.closeAll();
        server.stop(0);
        executor.shutdownNow();
        try {
            executor.awaitTermination(2, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        crisisSurgeService.close();
    }
    public int port() { return server.getAddress().getPort(); }

    private void health(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"GET".equals(ex.getRequestMethod())) { sendJson(ex, 405, errorMap("Method not allowed", "Method not allowed")); return; }
        Map<String, Object> dbInfo = new LinkedHashMap<>();
        dbInfo.put("driver", "sqlite");
        dbInfo.put("persistent", true);
        dbInfo.put("label", "SQLite (Java 21)");
        dbInfo.put("path", dbPath);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("service", "RahatRelay");
        out.put("mode", "java");
        out.put("sseSupported", true);
        out.put("database", dbInfo);
        sendJson(ex, 200, out);
    }

    private void requests(HttpExchange ex) throws IOException {
        try {
            if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
            String path = ex.getRequestURI().getPath();
            if ("GET".equals(ex.getRequestMethod())) {
                if (path.startsWith("/api/requests/") && path.endsWith("/recommend-resource")) {
                    recommendResource(ex, path);
                    return;
                }
                if (path.startsWith("/api/requests/") && path.length() > "/api/requests/".length()) {
                    getRequestById(ex, path.substring("/api/requests/".length()));
                    return;
                }
                List<Map<String, Object>> list = requestService.listAll().stream().map(this::requestToMap).collect(Collectors.toList());
                sendJson(ex, 200, Map.of("items", list));
                return;
            }
            if ("POST".equals(ex.getRequestMethod())) {
                if (path.startsWith("/api/requests/") && path.endsWith("/complete")) {
                    completeRequest(ex, path);
                    return;
                }
                Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
                String location = str(body.get("location"));
                String area = str(body.getOrDefault("area", "Unknown"));
                int household = toInt(body.getOrDefault("householdSize", 1), 1);
                NeedType need = NeedType.valueOf(str(body.getOrDefault("need", "RESCUE")).toUpperCase());
                boolean medical = toBool(body.get("medical"));
                boolean children = toBool(body.get("children"));
                boolean elderly = toBool(body.get("elderly"));
                String notes = str(body.getOrDefault("notes", ""));
                UUID clientId = body.get("id") == null || str(body.get("id")).isBlank() ? UUID.randomUUID() : UUID.fromString(str(body.get("id")));
                RescueRequest r = requestService.submit(location, area, household, need, medical, children, elderly, notes, clientId);
                sendJson(ex, 201, Map.of("ok", true, "request", requestToMap(r)));
                return;
            }
            sendJson(ex, 405, errorMap("Method not allowed", "Method not allowed"));
        } catch (DuplicateRequestException e) {
            sendJson(ex, 409, errorMap(e.getMessage(), "Duplicate request."));
        } catch (Exception e) {
            sendJson(ex, 400, errorMap(e.getMessage(), "Invalid request."));
        }
    }

    private void getRequestById(HttpExchange ex, String requestId) throws IOException {
        try {
            UUID.fromString(requestId);
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, errorMap("Invalid request id.", "Invalid request id."));
            return;
        }
        Optional<RescueRequest> found = requestService.findById(requestId);
        if (found.isEmpty()) {
            sendJson(ex, 404, errorMap("Request not found", "Request not found"));
            return;
        }
        sendJson(ex, 200, Map.of("ok", true, "request", requestToMap(found.get())));
    }

    private void completeRequest(HttpExchange ex, String path) throws IOException {
        Session session = requirePermission(ex, Permission.REQUESTS_ASSIGN);
        if (session == null) return;
        String prefix = "/api/requests/";
        String suffix = "/complete";
        String requestId = path.substring(prefix.length(), path.length() - suffix.length());
        try {
            UUID.fromString(requestId);
            boolean ok = assignmentService.complete(requestId, session.username);
            RescueRequest updated = requestService.findById(requestId).orElseThrow();
            sendJson(ex, 200, Map.of("ok", ok, "request", requestToMap(updated), "actor", session.username));
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, errorMap("Invalid request id.", "Invalid request id."));
        } catch (ValidationException e) {
            sendJson(ex, 404, errorMap(e.getMessage(), "Request not found."));
        } catch (AssignmentConflictException e) {
            sendJson(ex, 409, errorMap(e.getMessage(), "Could not complete request."));
        }
    }

    private void recommendResource(HttpExchange ex, String path) throws IOException {
        Session session = requirePermission(ex, Permission.REQUESTS_ASSIGN);
        if (session == null) return;
        String prefix = "/api/requests/";
        String suffix = "/recommend-resource";
        String requestId = path.substring(prefix.length(), path.length() - suffix.length());
        try {
            UUID.fromString(requestId);
            RescueRequest request = requestService.findById(requestId)
                    .orElseThrow(() -> new NoSuchElementException("Request not found"));
            Optional<ResourceRecommendation> recommendation =
                    autoMatchService.recommend(request, resourceRepo.findAll());
            Map<String, Object> response = new LinkedHashMap<>();
            response.put("requestId", requestId);
            response.put("recommendation", recommendation.map(r -> {
                Map<String, Object> item = new LinkedHashMap<>(resourceToMap(r.resource()));
                item.put("matchScore", r.matchScore());
                item.put("reason", r.reason());
                return item;
            }).orElse(null));
            sendJson(ex, 200, response);
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, Map.of("error", "Invalid request id."));
        } catch (NoSuchElementException e) {
            sendJson(ex, 404, Map.of("error", e.getMessage()));
        }
    }

    private void smsBridge(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error", "Method not allowed")); return; }
        try {
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            ParsedSmsRequest parsed = smsBridgeParser.parse(str(body.get("message")));
            UUID clientId = body.get("id") == null || str(body.get("id")).isBlank()
                    ? UUID.randomUUID() : UUID.fromString(str(body.get("id")));
            RescueRequest request = requestService.submit(parsed.location(), parsed.area(),
                    parsed.householdSize(), parsed.need(), parsed.medical(), parsed.children(),
                    parsed.elderly(), parsed.notes(), clientId, "SMS_BRIDGE");
            Map<String, Object> response = new LinkedHashMap<>();
            response.put("ok", true);
            response.put("location", parsed.location());
            response.put("area", parsed.area());
            response.put("need", parsed.need().name());
            response.put("request", requestToMap(request));
            sendJson(ex, 201, response);
        } catch (DuplicateRequestException e) {
            sendJson(ex, 409, errorMap(e.getMessage(), "Duplicate request."));
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, errorMap(e.getMessage(), "Invalid SMS payload."));
        } catch (Exception e) {
            LOGGER.log(Level.WARNING, "Could not process SMS bridge request", e);
            sendJson(ex, 500, errorMap("Could not process the SMS demo request.", "Could not process the SMS demo request."));
        }
    }

    private void demoSurge(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        String path = ex.getRequestURI().getPath();
        boolean statusRequest = "/api/demo/surge/status".equals(path);
        if (!statusRequest && !"/api/demo/surge".equals(path)) {
            sendJson(ex, 404, Map.of("error", "Unknown surge endpoint"));
            return;
        }
        String method = statusRequest ? "GET" : "POST";
        if (!method.equals(ex.getRequestMethod())) {
            sendJson(ex, 405, Map.of("error", "Method not allowed"));
            return;
        }
        Session session = requirePermission(ex, Permission.DEMO_SURGE);
        if (session == null) return;
        if (!statusRequest) {
            boolean started = crisisSurgeService.start(session.username);
            Map<String, Object> response = surgeStatusToMap(crisisSurgeService.status());
            response.put("started", started);
            sendJson(ex, started ? 202 : 200, response);
            return;
        }
        sendJson(ex, 200, surgeStatusToMap(crisisSurgeService.status()));
    }

    private Map<String, Object> surgeStatusToMap(CrisisSurgeService.SurgeStatus status) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("active", status.active());
        response.put("runId", status.runId());
        response.put("planned", status.planned());
        response.put("submitted", status.submitted());
        response.put("failed", status.failed());
        response.put("slaAlerts", status.slaAlerts());
        response.put("startedAt", status.startedAt());
        response.put("completedAt", status.completedAt());
        response.put("message", status.message());
        return response;
    }

    private void resources(HttpExchange ex) throws IOException {
        try {
            if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
            if ("GET".equals(ex.getRequestMethod())) {
                List<Map<String, Object>> list = resourceRepo.findAll().stream().map(this::resourceToMap).collect(Collectors.toList());
                sendJson(ex, 200, Map.of("items", list));
                return;
            }
            if ("POST".equals(ex.getRequestMethod())) {
                Session session = requirePermission(ex, Permission.RESOURCES_MANAGE);
                if (session == null) return;
                Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
                Resource r = new Resource(
                        str(body.get("id")),
                        str(body.get("name")),
                        ResourceType.valueOf(str(body.getOrDefault("type","BOAT")).toUpperCase()),
                        str(body.getOrDefault("area","A")),
                        body.get("available") == null || toBool(body.get("available")),
                        null
                );
                resourceRepo.save(r);
                auditService.record(session.username, "RESOURCE_CREATE", "Created resource " + r.id());
                events.publish("Resource created: " + r.id());
                sendJson(ex, 201, Map.of("ok", true, "resource", resourceToMap(r)));
                return;
            }
            sendJson(ex, 405, Map.of("error","Method not allowed"));
        } catch (Exception e) {
            sendJson(ex, 400, Map.of("ok", false, "error", e.getMessage()));
        }
    }

    private void donations(HttpExchange ex) throws IOException {
        try {
            if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
            if ("GET".equals(ex.getRequestMethod())) {
                List<Map<String, Object>> list = expiryService.sortDonationsByUrgency(donationRepo.findAll())
                        .stream()
                        .map(this::donationToMap)
                        .collect(Collectors.toList());
                sendJson(ex, 200, Map.of("items", list));
                return;
            }
            if ("POST".equals(ex.getRequestMethod())) {
                Session session = requirePermission(ex, Permission.DONATIONS_MANAGE);
                if (session == null) return;
                Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
                int boxes = toInt(body.getOrDefault("boxes", 0), 0);
                long expiresInMinutes = body.get("expiresInMinutes") != null
                        ? Long.parseLong(String.valueOf(body.get("expiresInMinutes")))
                        : 360L;
                Instant now = clock.now();
                Donation d = new Donation(
                        str(body.get("id")),
                        str(body.getOrDefault("donorName","Anonymous")),
                        str(body.getOrDefault("category","Food")),
                        boxes, boxes,
                        now, now.plusSeconds(expiresInMinutes * 60L)
                );
                donationRepo.save(d);
                auditService.record(session.username, "DONATION_CREATE", "Created donation " + d.id() + " boxes=" + boxes);
                events.publish("Donation created: " + d.id());
                sendJson(ex, 201, Map.of("ok", true, "donation", donationToMap(d)));
                return;
            }
            sendJson(ex, 405, Map.of("error","Method not allowed"));
        } catch (Exception e) {
            sendJson(ex, 400, Map.of("ok", false, "error", e.getMessage()));
        }
    }

    private void shortestRoute(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"GET".equals(ex.getRequestMethod())) {
            sendJson(ex, 405, errorMap("Method not allowed", "Method not allowed"));
            return;
        }
        try {
            Map<String, String> query = parseQueryParams(ex.getRequestURI().getRawQuery());
            String from = query.getOrDefault("from", "");
            String to = query.getOrDefault("to", "");
            int floodLevel = toInt(query.getOrDefault("floodLevel", "0"), 0);
            FloodRoutingService.RoutePlan plan = floodRoutingService.shortestRoute(from, to, floodLevel);
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("ok", true);
            out.put("from", plan.from());
            out.put("to", plan.to());
            out.put("floodLevel", plan.floodLevel());
            out.put("routeAvailable", plan.routeAvailable());
            out.put("path", plan.path());
            out.put("distance", plan.distance());
            out.put("blockedRoads", plan.blockedRoads().stream().map(this::roadToMap).collect(Collectors.toList()));
            out.put("roads", plan.roads().stream().map(this::roadToMap).collect(Collectors.toList()));
            sendJson(ex, 200, out);
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, errorMap(e.getMessage(), "Invalid route parameters."));
        }
    }

    private Map<String, Object> roadToMap(FloodRoutingService.RoadSegment road) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", road.id());
        m.put("from", road.from());
        m.put("to", road.to());
        m.put("name", road.name());
        m.put("weight", road.weight());
        m.put("blockedAtFloodLevel", road.blockedAtFloodLevel());
        m.put("blocked", road.blocked());
        return m;
    }

    private static Map<String, String> parseQueryParams(String rawQuery) {
        Map<String, String> params = new LinkedHashMap<>();
        if (rawQuery == null || rawQuery.isBlank()) return params;
        for (String pair : rawQuery.split("&")) {
            if (pair.isBlank()) continue;
            int eq = pair.indexOf('=');
            String rawKey = eq >= 0 ? pair.substring(0, eq) : pair;
            String rawVal = eq >= 0 ? pair.substring(eq + 1) : "";
            String key = java.net.URLDecoder.decode(rawKey, StandardCharsets.UTF_8);
            String val = java.net.URLDecoder.decode(rawVal, StandardCharsets.UTF_8);
            params.put(key, val);
        }
        return params;
    }

    private void assign(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        try {
            Session session = requirePermission(ex, Permission.REQUESTS_ASSIGN);
            if (session == null) return;
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            String requestId = str(body.get("requestId"));
            String resourceId = str(body.get("resourceId"));
            boolean ok = assignmentService.assign(requestId, resourceId, session.username);
            sendJson(ex, 200, Map.of("ok", ok, "requestId", requestId, "resourceId", resourceId, "actor", session.username));
        } catch (Exception e) {
            sendJson(ex, 409, Map.of("ok", false, "error", e.getMessage()));
        }
    }

    private void claimFood(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        try {
            Session session = requirePermission(ex, Permission.DONATIONS_CLAIM);
            if (session == null) return;
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            String donationId = str(body.get("donationId"));
            int boxes = toInt(body.getOrDefault("boxes", 1), 1);
            String actor = session.username;
            boolean ok = foodClaimService.claim(donationId, boxes, actor);
            sendJson(ex, 200, Map.of("ok", ok, "actor", actor));
        } catch (Exception e) {
            sendJson(ex, 409, Map.of("ok", false, "error", e.getMessage()));
        }
    }

    private void audit(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"GET".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        if ("/api/audit/verify".equals(ex.getRequestURI().getPath())) {
            Session session = requirePermission(ex, Permission.AUDIT_VERIFY);
            if (session == null) return;
            AuditVerification verification = auditRepo.verifyIntegrity();
            Map<String, Object> response = new LinkedHashMap<>();
            response.put("valid", verification.valid());
            response.put("totalRecords", verification.totalRecords());
            response.put("brokenAtId", verification.brokenAtId());
            response.put("message", verification.message());
            sendJson(ex, 200, response);
            return;
        }
        List<Map<String, Object>> list = auditService.all().stream().map(a -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", a.id().toString());
            m.put("at", a.at().toString());
            m.put("actor", a.actor());
            m.put("action", a.action());
            m.put("details", a.details());
            return m;
        }).collect(Collectors.toList());
        sendJson(ex, 200, Map.of("items", list));
    }

    private void login(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        try {
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            String username = str(body.get("username")).trim();
            String password = str(body.get("password"));
            var result = authService.login(username, password);
            if (result.isOk()) {
                User u = result.value();
                String token = UUID.randomUUID().toString() + UUID.randomUUID().toString().replace("-", "");
                sessionRepo.create(token, u.username(), Instant.now(), SESSION_LIFETIME);
                // audit/event are best-effort and must never break login
                try { auditService.record(u.username(), "LOGIN", "User signed in (" + u.role().name() + ")"); } catch (Exception ignore) { ignore.printStackTrace(); }
                try { events.publish("User signed in: " + u.username()); } catch (Exception ignore) { ignore.printStackTrace(); }
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("ok", true);
                out.put("token", token);
                out.put("username", u.username());
                out.put("role", u.role().name());
                out.put("permissions", permissionsFor(u.role()));
                sendJson(ex, 200, out);
            } else {
                try { auditService.record(username.isBlank() ? "unknown" : username, "LOGIN_FAILED", "Failed sign-in attempt"); } catch (Exception ignore) {}
                sendJson(ex, 401, Map.of("ok", false, "error", result.error()));
            }
        } catch (Exception e) {
            LOGGER.log(Level.SEVERE, "Sign-in request failed", e);
            sendJson(ex, 500, Map.of("ok", false, "error", "Unable to sign in right now."));
        }
    }

    private void requestOtp(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) {
            sendJson(ex, 405, Map.of("error", "Method not allowed"));
            return;
        }
        try {
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            OtpPurpose purpose = OtpPurpose.valueOf(
                    str(body.getOrDefault("purpose", "REGISTRATION")).toUpperCase());
            OtpService.IssuedCode issued = otpService.issue(str(body.get("phone")), purpose);
            sendJson(ex, 201, Map.of(
                    "ok", true,
                    "challengeId", issued.challengeId(),
                    "expiresAt", issued.expiresAt().toString(),
                    "demoCode", issued.demoCode()
            ));
        } catch (IllegalArgumentException | IllegalStateException e) {
            sendJson(ex, 400, errorMap(e.getMessage(), "Invalid OTP request."));
        } catch (Exception e) {
            LOGGER.log(Level.SEVERE, "Could not issue verification code", e);
            sendJson(ex, 500, errorMap("Unable to send a verification code.", "Unable to send a verification code."));
        }
    }

    private void verifyOtp(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) {
            sendJson(ex, 405, Map.of("error", "Method not allowed"));
            return;
        }
        try {
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            String phone = body.get("phone") != null && !str(body.get("phone")).isBlank()
                    ? str(body.get("phone")) : null;
            OtpPurpose purpose = body.get("purpose") != null && !str(body.get("purpose")).isBlank()
                    ? OtpPurpose.valueOf(str(body.get("purpose")).toUpperCase()) : null;
            boolean verified = otpService.verify(
                    str(body.get("challengeId")), str(body.get("code")), phone, purpose);
            sendJson(ex, verified ? 200 : 400, Map.of(
                    "ok", verified,
                    "verified", verified,
                    "error", verified ? "" : "Code invalid or expired."
            ));
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, Map.of("ok", false, "error", "Code invalid or expired."));
        } catch (Exception e) {
            LOGGER.log(Level.SEVERE, "Could not verify verification code", e);
            sendJson(ex, 500, Map.of("ok", false, "error", "Unable to verify this code."));
        }
    }

    private void invites(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) {
            sendJson(ex, 405, Map.of("error", "Method not allowed"));
            return;
        }
        try {
            Session session = requirePermission(ex, Permission.INVITATIONS_MANAGE);
            if (session == null) return;
            User actor = userRepo.findByUsername(session.username).orElseThrow();
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            UserRole role = UserRole.valueOf(str(body.get("role")).toUpperCase());
            int expiryMinutes = body.get("expiryMinutes") != null && !str(body.get("expiryMinutes")).isBlank()
                    ? Integer.parseInt(str(body.get("expiryMinutes"))) : 1440;
            InvitationService.IssuedInvitation issued = invitationService.create(
                    actor.organizationId(),
                    actor.districtId(),
                    role,
                    actor.username(),
                    java.time.Duration.ofMinutes(expiryMinutes)
            );
            auditService.record(session.username, "INVITATION_CREATED", "Created invitation for " + role.name());
            sendJson(ex, 201, Map.of(
                    "ok", true,
                    "token", issued.token(),
                    "role", issued.role().name(),
                    "expiresAt", issued.expiresAt().toString()
            ));
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, errorMap(e.getMessage(), "Invalid invitation request."));
        } catch (Exception e) {
            LOGGER.log(Level.SEVERE, "Could not create invitation", e);
            sendJson(ex, 500, errorMap("Unable to create invitation.", "Unable to create invitation."));
        }
    }

    private void acceptInvite(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) {
            sendJson(ex, 405, Map.of("error", "Method not allowed"));
            return;
        }
        try {
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            String token = str(body.get("token"));
            String phone = str(body.get("phone"));
            String username = str(body.get("username"));
            String password = str(body.get("password"));
            Instant now = Instant.now();
            invitationService.validateAcceptance(token, username, phone, password);
            if (!invitationService.isPending(token, now)) {
                sendJson(ex, 400, errorMap("Invitation is invalid, expired or already used.", "Invitation is invalid, expired or already used."));
                return;
            }
            if (userRepo.findByUsername(username).isPresent()) {
                sendJson(ex, 400, errorMap("That username is already in use.", "That username is already in use."));
                return;
            }
            boolean phoneVerified = otpService.verify(
                    str(body.get("challengeId")),
                    str(body.get("code")),
                    phone,
                    OtpPurpose.INVITATION
            );
            if (!phoneVerified) {
                sendJson(ex, 400, errorMap("Code invalid or expired.", "Code invalid or expired."));
                return;
            }
            User user = invitationService.accept(token, username, phone, password, now);
            auditService.record(user.username(), "INVITATION_ACCEPTED", "Accepted invitation as " + user.role().name());
            sendJson(ex, 201, Map.of("ok", true, "username", user.username(), "role", user.role().name()));
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, errorMap(e.getMessage(), "Could not accept invitation."));
        } catch (Exception e) {
            LOGGER.log(Level.SEVERE, "Could not accept invitation", e);
            sendJson(ex, 500, errorMap("Unable to accept invitation.", "Unable to accept invitation."));
        }
    }

    private void updateAccountStatus(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) {
            sendJson(ex, 405, Map.of("error", "Method not allowed"));
            return;
        }
        try {
            Session session = requirePermission(ex, Permission.USERS_MANAGE);
            if (session == null) return;
            User actor = userRepo.findByUsername(session.username).orElseThrow();
            Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
            AccountStatus targetStatus = AccountStatus.valueOf(str(body.get("status")).toUpperCase());
            User updated = accountLifecycleService.transition(
                    actor,
                    str(body.get("username")),
                    targetStatus,
                    str(body.get("reason"))
            );
            sendJson(ex, 200, Map.of("ok", true, "username", updated.username(),
                    "status", updated.status().name()));
        } catch (IllegalArgumentException e) {
            sendJson(ex, 400, errorMap(e.getMessage(), "Invalid account update."));
        } catch (SecurityException e) {
            sendJson(ex, 403, errorMap(e.getMessage(), "Forbidden."));
        } catch (Exception e) {
            LOGGER.log(Level.SEVERE, "Could not change account status", e);
            sendJson(ex, 500, errorMap("Unable to update account.", "Unable to update account."));
        }
    }

    private void me(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"GET".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        Session s = optionalSession(ex);
        if (s == null) { sendJson(ex, 401, Map.of("ok", false, "error", "Not signed in")); return; }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("username", s.username);
        out.put("role", s.role.name());
        out.put("permissions", permissionsFor(s.role));
        out.put("signedInAt", s.createdAt.toString());
        sendJson(ex, 200, out);
    }

    private void logout(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        Session s = optionalSession(ex);
        if (s != null) {
            sessionRepo.revoke(s.token, Instant.now());
            auditService.record(s.username, "LOGOUT", "User signed out");
            events.publish("User signed out: " + s.username);
        }
        sendJson(ex, 200, Map.of("ok", true));
    }

    private void eventsEndpoint(HttpExchange ex) throws IOException {
        if (!"GET".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        sse.connect(ex); // keeps response open
    }

    private void staticFile(HttpExchange ex) throws IOException {
        String method = ex.getRequestMethod();
        if (!"GET".equals(method) && !"HEAD".equals(method)) {
            byte[] denied = "Method not allowed".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(405, denied.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(denied); }
            return;
        }
        String rawPath = ex.getRequestURI().getPath();
        if (rawPath == null || rawPath.isEmpty() || rawPath.equals("/")) rawPath = "/index.html";
        if (rawPath.contains("\0") || rawPath.contains("\\") || rawPath.contains("..")) {
            byte[] bad = "Forbidden".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(400, bad.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(bad); }
            return;
        }
        String normalized;
        try {
            normalized = java.net.URI.create(rawPath).normalize().getPath();
        } catch (IllegalArgumentException e) {
            byte[] bad = "Bad request".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(400, bad.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(bad); }
            return;
        }
        if (normalized == null || !normalized.startsWith("/") || normalized.contains("..") || normalized.endsWith("/")) {
            byte[] notFound = "Not found".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(404, notFound.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(notFound); }
            return;
        }
        String resourcePath = "/web" + normalized;
        try (InputStream is = ApiServer.class.getResourceAsStream(resourcePath)) {
            if (is == null) {
                byte[] notFound = "Not found".getBytes(StandardCharsets.UTF_8);
                ex.sendResponseHeaders(404, notFound.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(notFound); }
                return;
            }
            byte[] bytes = is.readAllBytes();
            ex.getResponseHeaders().set("Content-Type", contentType(normalized));
            if ("HEAD".equals(method)) {
                ex.sendResponseHeaders(200, -1);
                ex.close();
                return;
            }
            ex.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(bytes); }
        }
    }

    private String contentType(String path) {
        if (path.endsWith(".html")) return "text/html; charset=utf-8";
        if (path.endsWith(".css")) return "text/css; charset=utf-8";
        if (path.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
        if (path.endsWith(".webp")) return "image/webp";
        if (path.endsWith(".json")) return "application/json; charset=utf-8";
        if (path.endsWith(".woff2")) return "font/woff2";
        if (path.endsWith(".ttf")) return "font/ttf";
        return "application/octet-stream";
    }

    private void sendJson(HttpExchange ex, int status, Map<String, Object> body) throws IOException {
        try {
            byte[] bytes = JsonUtil.obj(body).getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
            ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
            ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type, Authorization");
            ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
            if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) {
                ex.sendResponseHeaders(204, -1);
                ex.close();
                return;
            }
            ex.sendResponseHeaders(status, bytes.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(bytes); }
        } catch (Exception e) {
            e.printStackTrace();
            try { ex.close(); } catch (Exception ignored) {}
            throw e instanceof IOException io ? io : new IOException(e);
        }
    }

    private String readBody(HttpExchange ex) throws IOException {
        try (InputStream is = ex.getRequestBody()) {
            return new String(is.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private Session optionalSession(HttpExchange ex) {
        String auth = ex.getRequestHeaders().getFirst("Authorization");
        if (auth == null) return null;
        auth = auth.trim();
        if (auth.toLowerCase().startsWith("bearer ")) auth = auth.substring(7).trim();
        if (auth.isBlank()) return null;
        return sessionRepo.findActive(auth, Instant.now(), SESSION_LIFETIME)
                .map(info -> new Session(info.token(), info.username(), info.role(), info.createdAt()))
                .orElse(null);
    }

    private Session requirePermission(HttpExchange ex, Permission permission) throws IOException {
        Session s = optionalSession(ex);
        if (s == null) {
            sendJson(ex, 401, Map.of("ok", false, "error", "Sign-in required."));
            return null;
        }
        if (RolePermissions.allows(s.role, permission)) return s;
        sendJson(ex, 403, Map.of("ok", false, "error", "You do not have permission for this action."));
        return null;
    }

    private List<String> permissionsFor(UserRole role) {
        return RolePermissions.codesFor(role);
    }

    private Map<String, Object> requestToMap(RescueRequest r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", r.id().toString());
        m.put("location", r.location());
        m.put("area", r.area());
        m.put("householdSize", r.householdSize());
        m.put("need", r.need().name());
        m.put("medical", r.medical());
        m.put("children", r.children());
        m.put("elderly", r.elderly());
        m.put("notes", r.notes());
        m.put("status", r.status().name());
        m.put("createdAt", r.createdAt().toString());
        m.put("assignedResourceId", r.assignedResourceId());
        m.put("priorityScore", r.storedPriorityScore());
        m.put("scoreBreakdown", r.scoreBreakdown());
        m.put("source", r.source());
        return m;
    }
    private Map<String, Object> resourceToMap(Resource r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", r.id()); m.put("name", r.name()); m.put("type", r.type().name());
        m.put("area", r.area()); m.put("available", r.available()); m.put("assignedRequestId", r.assignedRequestId());
        return m;
    }
    private Map<String, Object> donationToMap(Donation d) {
        ExpiryService.ExpiryAssessment expiry = expiryService.assess(d);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", d.id()); m.put("donorName", d.donorName()); m.put("category", d.category());
        m.put("totalBoxes", d.totalBoxes()); m.put("remainingBoxes", d.remainingBoxes());
        m.put("preparedAt", d.preparedAt().toString()); m.put("expiresAt", d.expiresAt().toString());
        m.put("expiryStatus", expiry.status().name());
        m.put("remainingSeconds", expiry.remainingSeconds());
        m.put("remainingMinutes", expiry.remainingMinutes());
        m.put("remainingLabel", expiry.remainingLabel());
        return m;
    }

    private static Map<String, Object> errorMap(String message, String fallback) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ok", false);
        m.put("error", (message == null || message.isBlank()) ? fallback : message);
        return m;
    }

    private static String str(Object o) { return o == null ? "" : String.valueOf(o); }
    private static int toInt(Object o, int def) { if (o instanceof Number n) return n.intValue(); try { return Integer.parseInt(String.valueOf(o)); } catch (Exception e) { return def; } }
    private static boolean toBool(Object o) { if (o instanceof Boolean b) return b; return "true".equalsIgnoreCase(String.valueOf(o)); }

    private static final class Session {
        final String token; final String username; final UserRole role; final Instant createdAt;
        Session(String token, String username, UserRole role, Instant createdAt) { this.token = token; this.username = username; this.role = role; this.createdAt = createdAt; }
    }

    // Simple built-in implementations for Phase C.
    static final class SystemClock implements Clock { public Instant now() { return Instant.now(); } }
    static final class SimpleNetworkStatus implements NetworkStatus {
        private volatile boolean online;
        SimpleNetworkStatus(boolean online) { this.online = online; }
        public boolean isOnline() { return online; }
        public void setOnline(boolean online) { this.online = online; }
    }
}
