package com.rahatrelay.web;

import com.rahatrelay.model.Donation;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.Database;
import com.rahatrelay.repository.SqliteDonationRepository;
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
import java.time.Instant;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class FloodRoutingAndExpiryApiTest {
    @TempDir
    Path tempDir;

    @Test
    void shortestRouteEndpointRecomputesOnFloodLevel() throws Exception {
        Database db = new Database(tempDir.resolve("routing.db").toString());
        db.init();
        ApiServer server = new ApiServer(0, db);
        server.start();
        try {
            HttpClient client = HttpClient.newHttpClient();
            HttpResponse<String> dry = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port()
                            + "/api/routes/shortest?from=Sector%20B&to=Sector%20A&floodLevel=0")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, dry.statusCode());
            assertTrue(dry.body().contains("\"routeAvailable\":true"));
            assertTrue(dry.body().contains("[\"Sector B\",\"Sector A\"]"));

            HttpResponse<String> detour = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port()
                            + "/api/routes/shortest?from=Sector%20B&to=Sector%20A&floodLevel=2")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, detour.statusCode());
            assertTrue(detour.body().contains("[\"Sector B\",\"Sector C\",\"Sector A\"]"));

            HttpResponse<String> cutoff = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port()
                            + "/api/routes/shortest?from=Sector%20A&to=Sector%20D&floodLevel=3")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, cutoff.statusCode());
            assertTrue(cutoff.body().contains("\"routeAvailable\":false"));
        } finally {
            server.stop();
        }
    }

    @Test
    void donationsSortByExpiryUrgencyAndRejectExpiredClaims() throws Exception {
        Database db = new Database(tempDir.resolve("expiry-api.db").toString());
        db.init();
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("coord", "coord123", UserRole.COORDINATOR);

        SqliteDonationRepository repo = new SqliteDonationRepository(db);
        Instant now = Instant.now();
        repo.save(new Donation("DON-OK", "Donor OK", "Food", 20, 20, now.minusSeconds(600), now.plusSeconds(6 * 3600)));
        repo.save(new Donation("DON-EXP", "Donor Old", "Milk", 15, 15, now.minusSeconds(7200), now.minusSeconds(300)));
        repo.save(new Donation("DON-SOON", "Donor Urgent", "Bread", 20, 20, now.minusSeconds(600), now.plusSeconds(1800)));

        ApiServer server = new ApiServer(0, db);
        server.start();
        try {
            HttpClient client = HttpClient.newHttpClient();
            HttpResponse<String> listRes = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/donations")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, listRes.statusCode());
            int soonIdx = listRes.body().indexOf("DON-SOON");
            int okIdx = listRes.body().indexOf("DON-OK");
            int expIdx = listRes.body().indexOf("DON-EXP");
            assertTrue(soonIdx >= 0 && okIdx > soonIdx && expIdx > okIdx, "Expected order EXPIRING_SOON < OK < EXPIRED: " + listRes.body());
            assertTrue(listRes.body().contains("\"expiryStatus\":\"EXPIRING_SOON\""));
            assertTrue(listRes.body().contains("\"expiryStatus\":\"EXPIRED\""));

            HttpResponse<String> loginRes = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/login"))
                            .header("Content-Type", "application/json")
                            .POST(HttpRequest.BodyPublishers.ofString("{\"username\":\"coord\",\"password\":\"coord123\"}"))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
            Map<String, Object> loginBody = JsonUtil.parseFlatObject(loginRes.body());
            String token = String.valueOf(loginBody.get("token"));

            HttpResponse<String> expiredClaim = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/claim-food"))
                            .header("Content-Type", "application/json")
                            .header("Authorization", "Bearer " + token)
                            .POST(HttpRequest.BodyPublishers.ofString("{\"donationId\":\"DON-EXP\",\"boxes\":5}"))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(409, expiredClaim.statusCode());
            assertTrue(expiredClaim.body().toLowerCase().contains("expired"));
            assertEquals(15, repo.findById("DON-EXP").orElseThrow().remainingBoxes());
        } finally {
            server.stop();
        }
    }
}
