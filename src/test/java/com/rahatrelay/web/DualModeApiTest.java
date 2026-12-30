package com.rahatrelay.web;

import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.Database;
import com.rahatrelay.repository.SqliteUserRepository;
import com.rahatrelay.service.AuthService;
import com.rahatrelay.service.PasswordHasher;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** End-to-end API checks for greeting, advisor, provider marketplace, booking and AI companion. */
class DualModeApiTest {
    @TempDir
    Path tempDir;

    private record Server(Database db, ApiServer api, HttpClient client, String base) {}

    private Server start(String name) throws Exception {
        Database db = new Database(tempDir.resolve(name).toString());
        db.init();
        AuthService auth = new AuthService(new SqliteUserRepository(db), new PasswordHasher());
        auth.register("admin", "admin123", "Ayesha Khan", UserRole.ADMIN);
        auth.register("provider", "prov123", "Raza Electrical", UserRole.PROVIDER);
        auth.register("resident", "res123", "Sana Tariq", UserRole.RESIDENT);
        ApiServer api = new ApiServer(0, db);
        api.start();
        return new Server(db, api, HttpClient.newHttpClient(), "http://127.0.0.1:" + api.port());
    }

    private HttpResponse<String> post(Server s, String path, String json, String token) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(s.base + path))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json));
        if (token != null) b.header("Authorization", "Bearer " + token);
        return s.client.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> get(Server s, String path, String token) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(s.base + path)).GET();
        if (token != null) b.header("Authorization", "Bearer " + token);
        return s.client.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    private String login(Server s, String username, String password) throws Exception {
        HttpResponse<String> r = post(s, "/api/login",
                "{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}", null);
        assertEquals(200, r.statusCode());
        return (String) JsonUtil.parseObject(r.body()).get("token");
    }

    @Test
    void loginAndMeGreetUserByNameAndNameCanBeUpdated() throws Exception {
        Server s = start("greeting-api.db");
        try {
            HttpResponse<String> login = post(s, "/api/login",
                    "{\"username\":\"resident\",\"password\":\"res123\"}", null);
            Map<String, Object> body = JsonUtil.parseObject(login.body());
            assertEquals("Assalam-o-Alaikum, Sana Tariq!", body.get("greeting"));
            assertEquals("Sana Tariq", body.get("displayName"));
            String token = (String) body.get("token");

            Map<String, Object> me = JsonUtil.parseObject(get(s, "/api/me", token).body());
            assertEquals("Assalam-o-Alaikum, Sana Tariq!", me.get("greeting"));

            HttpResponse<String> updated = post(s, "/api/profile/name",
                    "{\"displayName\":\"Sana Ahmed\"}", token);
            assertEquals(200, updated.statusCode());
            assertEquals("Assalam-o-Alaikum, Sana Ahmed!", JsonUtil.parseObject(updated.body()).get("greeting"));
        } finally {
            s.api().stop();
        }
    }

    @Test
    void advisorListingsApprovalAndAtomicBookingWorkEndToEnd() throws Exception {
        Server s = start("dual-api.db");
        try {
            Map<String, Object> advice = JsonUtil.parseObject(post(s, "/api/home/advise",
                    "{\"issue\":\"Leaking kitchen tap\",\"language\":\"auto\"}", null).body());
            assertEquals("PLUMBING", advice.get("category"));
            assertEquals("DIY_SAFE", advice.get("safetyLevel"));
            assertTrue(advice.containsKey("estimate"));

            Map<String, Object> danger = JsonUtil.parseObject(post(s, "/api/home/advise",
                    "{\"issue\":\"Sparks from the main electrical panel\"}", null).body());
            assertEquals("CALL_PROFESSIONAL", danger.get("safetyLevel"));

            String providerToken = login(s, "provider", "prov123");
            String adminToken = login(s, "admin", "admin123");
            String residentToken = login(s, "resident", "res123");

            HttpResponse<String> created = post(s, "/api/listings",
                    "{\"category\":\"ELECTRICAL\",\"title\":\"Safe socket repair\",\"description\":\"Certified socket and switch repair at your home\",\"area\":\"Sector A\",\"phone\":\"+923001112233\",\"pkrMin\":700,\"pkrMax\":2500}",
                    providerToken);
            assertEquals(201, created.statusCode());
            @SuppressWarnings("unchecked")
            Map<String, Object> listing = (Map<String, Object>) JsonUtil.parseObject(created.body()).get("listing");
            assertEquals("PENDING", listing.get("status"));
            String listingId = (String) listing.get("id");

            // Unapproved provider cannot be booked, and a provider cannot self-approve.
            assertEquals(403, post(s, "/api/listings/" + listingId + "/approve", "{}", providerToken).statusCode());
            assertEquals(409, post(s, "/api/home/requests",
                    "{\"listingId\":\"" + listingId + "\",\"issue\":\"Socket not working\",\"customerName\":\"Sana Tariq\",\"address\":\"House 12, Street 4\"}",
                    residentToken).statusCode());
            assertEquals(200, post(s, "/api/listings/" + listingId + "/approve", "{}", adminToken).statusCode());

            String bookingBody = "{\"id\":\"" + UUID.randomUUID() + "\",\"listingId\":\"" + listingId
                    + "\",\"issue\":\"Socket not working\",\"customerName\":\"Sana Tariq\",\"address\":\"House 12, Street 4\",\"estimatedPkrMin\":800,\"estimatedPkrMax\":2500}";
            HttpResponse<String> firstBooking = post(s, "/api/home/requests", bookingBody, residentToken);
            assertEquals(201, firstBooking.statusCode());
            String firstId = (String) ((Map<?, ?>) JsonUtil.parseObject(firstBooking.body()).get("request")).get("id");
            HttpResponse<String> replay = post(s, "/api/home/requests", bookingBody, residentToken);
            assertEquals(201, replay.statusCode(), "Duplicate client UUID replays the same booking idempotently");
            assertEquals(firstId, ((Map<?, ?>) JsonUtil.parseObject(replay.body()).get("request")).get("id"));
            assertEquals(409, post(s, "/api/home/requests",
                    "{\"id\":\"" + UUID.randomUUID() + "\",\"listingId\":\"" + listingId
                            + "\",\"issue\":\"Fan socket dead\",\"customerName\":\"Ali\",\"address\":\"House 14, Street 4\"}",
                    null).statusCode(), "Second active booking on same provider must be rejected");

            assertEquals(200, get(s, "/api/listings?category=ELECTRICAL", null).statusCode());
            assertEquals(200, get(s, "/api/listings?all=true", adminToken).statusCode());
            assertEquals(403, get(s, "/api/listings?all=true", providerToken).statusCode());
        } finally {
            s.api().stop();
        }
    }

    @Test
    void aiChatWorksInResidentAndCopilotModesWithRoleCheck() throws Exception {
        Server s = start("ai-api.db");
        try {
            String residentToken = login(s, "resident", "res123");
            HttpResponse<String> intake = post(s, "/api/ai/chat",
                    "{\"mode\":\"resident_intake\",\"language\":\"auto\",\"message\":\"Sector A near the school, 4 people, need food\"}",
                    residentToken);
            assertEquals(200, intake.statusCode());
            assertTrue(intake.body().contains("Sector A"));
            assertTrue(intake.body().contains("\"readyToSubmit\":true"));

            assertEquals(403, post(s, "/api/ai/chat",
                    "{\"mode\":\"coordinator_copilot\",\"message\":\"How many boats?\"}", residentToken).statusCode());
            String adminToken = login(s, "admin", "admin123");
            HttpResponse<String> copilot = post(s, "/api/ai/chat",
                    "{\"mode\":\"coordinator_copilot\",\"message\":\"How many boats are available?\"}", adminToken);
            assertEquals(200, copilot.statusCode());
            assertTrue(copilot.body().contains("dataReferences"));
        } finally {
            s.api().stop();
        }
    }
}
