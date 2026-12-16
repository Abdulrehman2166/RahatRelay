package com.rahatrelay.web;

import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.*;
import com.rahatrelay.repository.*;
import com.rahatrelay.service.*;
import com.rahatrelay.sync.OfflineSyncService;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.*;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

/** JDK HTTP server: static files + JSON API + SSE + simple session auth. */
public class ApiServer {
    private final HttpServer server;
    private final Database db;
    private final SqliteRequestRepository requestRepo;
    private final SqliteResourceRepository resourceRepo;
    private final SqliteDonationRepository donationRepo;
    private final SqliteAuditRepository auditRepo;
    private final SqliteUserRepository userRepo;
    private final RequestService requestService;
    private final AssignmentService assignmentService;
    private final FoodClaimService foodClaimService;
    private final AuditService auditService;
    private final AuthService authService;
    private final OfflineSyncService offlineSyncService;
    private final EventBus<String> events;
    private final SseHub sse = new SseHub();
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    public ApiServer(int port, Database db) throws IOException {
        this.db = db;
        this.requestRepo = new SqliteRequestRepository(db);
        this.resourceRepo = new SqliteResourceRepository(db);
        this.donationRepo = new SqliteDonationRepository(db);
        this.auditRepo = new SqliteAuditRepository(db);
        this.userRepo = new SqliteUserRepository(db);

        this.events = new EventBus<>();
        Clock clock = new SystemClock();
        this.auditService = new AuditService(auditRepo, clock);
        this.requestService = new RequestService(requestRepo, clock, new SimpleNetworkStatus(true), auditService, events);
        this.assignmentService = new AssignmentService(requestRepo, resourceRepo, auditService, events);
        this.foodClaimService = new FoodClaimService(donationRepo, auditService, events);
        this.authService = new AuthService(userRepo, new PasswordHasher());
        this.offlineSyncService = new OfflineSyncService(requestRepo, new SimpleNetworkStatus(true), auditService);

        events.subscribe(msg -> sse.broadcast("update", JsonUtil.obj(Map.of("message", msg, "at", Instant.now().toString()))));

        server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        server.createContext("/api/health", this::health);
        server.createContext("/api/requests", this::requests);
        server.createContext("/api/resources", this::resources);
        server.createContext("/api/donations", this::donations);
        server.createContext("/api/assign", this::assign);
        server.createContext("/api/claim-food", this::claimFood);
        server.createContext("/api/audit", this::audit);
        server.createContext("/api/login", this::login);
        server.createContext("/api/logout", this::logout);
        server.createContext("/api/me", this::me);
        server.createContext("/api/events", this::eventsEndpoint);
        server.createContext("/", this::staticFile);
    }

    public void start() { server.start(); }
    public void stop() { server.stop(0); }
    public int port() { return server.getAddress().getPort(); }

    private void health(HttpExchange ex) throws IOException {
        if (!"GET".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        sendJson(ex, 200, Map.of("ok", true, "service", "RahatRelay"));
    }

    private void requests(HttpExchange ex) throws IOException {
        try {
            if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
            if ("GET".equals(ex.getRequestMethod())) {
                List<Map<String, Object>> list = requestRepo.findAll().stream().map(this::requestToMap).collect(Collectors.toList());
                sendJson(ex, 200, Map.of("items", list));
                return;
            }
            if ("POST".equals(ex.getRequestMethod())) {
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
            sendJson(ex, 405, Map.of("error","Method not allowed"));
        } catch (Exception e) {
            sendJson(ex, 400, Map.of("ok", false, "error", e.getMessage()));
        }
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
                Session session = requireRole(ex, UserRole.ADMIN, UserRole.COORDINATOR);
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
                List<Map<String, Object>> list = donationRepo.findAll().stream().map(this::donationToMap).collect(Collectors.toList());
                sendJson(ex, 200, Map.of("items", list));
                return;
            }
            if ("POST".equals(ex.getRequestMethod())) {
                Session session = requireRole(ex, UserRole.ADMIN, UserRole.COORDINATOR);
                if (session == null) return;
                Map<String, Object> body = JsonUtil.parseFlatObject(readBody(ex));
                int boxes = toInt(body.getOrDefault("boxes", 0), 0);
                Donation d = new Donation(
                        str(body.get("id")),
                        str(body.getOrDefault("donorName","Anonymous")),
                        str(body.getOrDefault("category","Food")),
                        boxes, boxes,
                        Instant.now(), Instant.now().plusSeconds(6 * 3600)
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

    private void assign(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) { sendJson(ex, 204, Map.of("ok", true)); return; }
        if (!"POST".equals(ex.getRequestMethod())) { sendJson(ex, 405, Map.of("error","Method not allowed")); return; }
        try {
            Session session = requireRole(ex, UserRole.ADMIN, UserRole.COORDINATOR);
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
            Session session = requireRole(ex, UserRole.ADMIN, UserRole.COORDINATOR);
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
                Session s = new Session(token, u.username(), u.role(), Instant.now());
                sessions.put(token, s);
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
            e.printStackTrace();
            try { sendJson(ex, 400, Map.of("ok", false, "error", String.valueOf(e.getMessage()))); } catch (Exception ignored) {}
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
            sessions.remove(s.token);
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
        String path = ex.getRequestURI().getPath();
        if (path == null || path.equals("/")) path = "/index.html";
        String resourcePath = "/web" + path;
        try (InputStream is = ApiServer.class.getResourceAsStream(resourcePath)) {
            if (is == null) {
                byte[] notFound = "Not found".getBytes(StandardCharsets.UTF_8);
                ex.sendResponseHeaders(404, notFound.length);
                try (OutputStream os = ex.getResponseBody()) { os.write(notFound); }
                return;
            }
            byte[] bytes = is.readAllBytes();
            ex.getResponseHeaders().set("Content-Type", contentType(path));
            ex.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(bytes); }
        }
    }

    private String contentType(String path) {
        if (path.endsWith(".html")) return "text/html; charset=utf-8";
        if (path.endsWith(".css")) return "text/css; charset=utf-8";
        if (path.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (path.endsWith(".svg")) return "image/svg+xml";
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
        return sessions.get(auth);
    }

    private Session requireRole(HttpExchange ex, UserRole... roles) throws IOException {
        Session s = optionalSession(ex);
        if (s == null) {
            sendJson(ex, 401, Map.of("ok", false, "error", "Sign-in required."));
            return null;
        }
        for (UserRole r : roles) if (s.role == r) return s;
        sendJson(ex, 403, Map.of("ok", false, "error", "You do not have permission for this action."));
        return null;
    }

    private List<String> permissionsFor(UserRole role) {
        List<String> p = new ArrayList<>();
        p.add("requests.read");
        p.add("requests.create");
        p.add("resources.read");
        p.add("donations.read");
        p.add("audit.read");
        if (role == UserRole.COORDINATOR || role == UserRole.ADMIN) {
            p.add("requests.assign");
            p.add("resources.manage");
            p.add("donations.manage");
            p.add("donations.claim");
            p.add("sync.run");
        }
        if (role == UserRole.VOLUNTEER) {
            p.add("requests.update_status");
        }
        if (role == UserRole.ADMIN) {
            p.add("users.manage");
            p.add("system.demo");
        }
        return p;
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
        m.put("priorityScore", r.priorityScore(Instant.now()));
        return m;
    }
    private Map<String, Object> resourceToMap(Resource r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", r.id()); m.put("name", r.name()); m.put("type", r.type().name());
        m.put("area", r.area()); m.put("available", r.available()); m.put("assignedRequestId", r.assignedRequestId());
        return m;
    }
    private Map<String, Object> donationToMap(Donation d) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", d.id()); m.put("donorName", d.donorName()); m.put("category", d.category());
        m.put("totalBoxes", d.totalBoxes()); m.put("remainingBoxes", d.remainingBoxes());
        m.put("preparedAt", d.preparedAt().toString()); m.put("expiresAt", d.expiresAt().toString());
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
