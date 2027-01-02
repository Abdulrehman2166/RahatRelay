package com.rahatrelay.web;

import com.rahatrelay.model.*;
import com.rahatrelay.repository.*;
import com.rahatrelay.service.AuthService;
import com.rahatrelay.service.PasswordHasher;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.CleanupMode;
import org.junit.jupiter.api.io.TempDir;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class ApiServerConcurrencyTest {
    @TempDir(cleanup = CleanupMode.NEVER)
    Path tempDir;

    @Test
    void concurrentAssignRequests_onlyOneWins() throws Exception {
        Database db = new Database(tempDir.resolve("api.db").toString());
        db.init();
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("coord", "coord123", UserRole.COORDINATOR);

        SqliteRequestRepository reqRepo = new SqliteRequestRepository(db);
        SqliteResourceRepository resRepo = new SqliteResourceRepository(db);
        UUID req1 = UUID.randomUUID();
        UUID req2 = UUID.randomUUID();
        Instant now = Instant.now();
        reqRepo.save(new RescueRequest(req1, "Loc 1", "A", 2, NeedType.RESCUE, false,false,false,"", RequestStatus.PENDING, now, null));
        reqRepo.save(new RescueRequest(req2, "Loc 2", "A", 2, NeedType.RESCUE, false,false,false,"", RequestStatus.PENDING, now, null));
        resRepo.save(new Resource("BOAT-1","Boat 1", ResourceType.BOAT, "A", true, null));

        ApiServer server = new ApiServer(0, db); // ephemeral port
        server.start();
        HttpClient client = HttpClient.newHttpClient();
        String token = login(client, server.port());
        String url = "http://127.0.0.1:" + server.port() + "/api/assign";

        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(2);
        AtomicInteger okCount = new AtomicInteger();
        AtomicInteger conflictCount = new AtomicInteger();

        Runnable r1 = () -> {
            try {
                start.await();
                String body = "{\"requestId\":\"" + req1 + "\",\"resourceId\":\"BOAT-1\",\"coordinator\":\"c1\"}";
                HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer " + token)
                        .POST(HttpRequest.BodyPublishers.ofString(body)).build();
                HttpResponse<String> resp = client.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200 && resp.body().contains("\"ok\":true")) okCount.incrementAndGet();
                else conflictCount.incrementAndGet();
            } catch (Exception e) { conflictCount.incrementAndGet(); }
            finally { done.countDown(); }
        };
        Runnable r2 = () -> {
            try {
                start.await();
                String body = "{\"requestId\":\"" + req2 + "\",\"resourceId\":\"BOAT-1\",\"coordinator\":\"c2\"}";
                HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer " + token)
                        .POST(HttpRequest.BodyPublishers.ofString(body)).build();
                HttpResponse<String> resp = client.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() == 200 && resp.body().contains("\"ok\":true")) okCount.incrementAndGet();
                else conflictCount.incrementAndGet();
            } catch (Exception e) { conflictCount.incrementAndGet(); }
            finally { done.countDown(); }
        };

        Thread t1 = new Thread(r1);
        Thread t2 = new Thread(r2);
        t1.start(); t2.start();
        start.countDown();
        done.await();
        server.stop();

        assertEquals(1, okCount.get(), "Exactly one API assign should succeed");
        assertEquals(1, conflictCount.get(), "Exactly one API assign should fail/conflict");

        Resource boat = resRepo.findById("BOAT-1").orElseThrow();
        assertFalse(boat.available());
        long assigned = reqRepo.findAll().stream().filter(r -> r.status() == RequestStatus.ASSIGNED).count();
        assertEquals(1, assigned);
    }

    @Test
    void guestCannotAssignOrClaimFood() throws Exception {
        Database db = new Database(tempDir.resolve("guest-api.db").toString());
        db.init();
        SqliteRequestRepository reqRepo = new SqliteRequestRepository(db);
        SqliteResourceRepository resRepo = new SqliteResourceRepository(db);
        SqliteDonationRepository donationRepo = new SqliteDonationRepository(db);
        UUID requestId = UUID.randomUUID();
        Instant now = Instant.now();
        reqRepo.save(new RescueRequest(requestId, "Loc 1", "A", 2, NeedType.RESCUE,
                false, false, false, "", RequestStatus.PENDING, now, null));
        resRepo.save(new Resource("BOAT-1", "Boat 1", ResourceType.BOAT, "A", true, null));
        donationRepo.save(new Donation("DON-1", "Food bank", "Food", 10, 10, now, now.plusSeconds(3600)));

        ApiServer server = new ApiServer(0, db);
        server.start();
        try {
            HttpClient client = HttpClient.newHttpClient();
            HttpResponse<String> assign = post(client, server.port(), "/api/assign",
                    "{\"requestId\":\"" + requestId + "\",\"resourceId\":\"BOAT-1\"}");
            HttpResponse<String> claim = post(client, server.port(), "/api/claim-food",
                    "{\"donationId\":\"DON-1\",\"boxes\":5}");

            assertEquals(401, assign.statusCode());
            assertEquals(401, claim.statusCode());
            assertTrue(resRepo.findById("BOAT-1").orElseThrow().available());
            assertEquals(10, donationRepo.findById("DON-1").orElseThrow().remainingBoxes());
        } finally {
            server.stop();
        }
    }

    @Test
    void auditorCannotAssignResources() throws Exception {
        Database db = new Database(tempDir.resolve("auditor-api.db").toString());
        db.init();
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("auditor", "audit123", UserRole.AUDITOR);
        UUID requestId = UUID.randomUUID();
        Instant now = Instant.now();
        new SqliteRequestRepository(db).save(new RescueRequest(requestId, "Loc 1", "A", 2, NeedType.RESCUE,
                false, false, false, "", RequestStatus.PENDING, now, null));
        new SqliteResourceRepository(db).save(new Resource("BOAT-1", "Boat 1", ResourceType.BOAT, "A", true, null));

        ApiServer server = new ApiServer(0, db);
        server.start();
        try {
            HttpClient client = HttpClient.newHttpClient();
            String token = (String) JsonUtil.parseFlatObject(
                    post(client, server.port(), "/api/login",
                            "{\"username\":\"auditor\",\"password\":\"audit123\"}").body()).get("token");
            HttpRequest request = HttpRequest.newBuilder(URI.create(
                            "http://127.0.0.1:" + server.port() + "/api/assign"))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + token)
                    .POST(HttpRequest.BodyPublishers.ofString(
                            "{\"requestId\":\"" + requestId + "\",\"resourceId\":\"BOAT-1\"}"))
                    .build();

            assertEquals(403, client.send(request, HttpResponse.BodyHandlers.ofString()).statusCode());
            assertTrue(new SqliteResourceRepository(db).findById("BOAT-1").orElseThrow().available());
        } finally {
            server.stop();
        }
    }

    @Test
    void supportsGetRequestCompleteLifecycleDuplicate409AndBlocksPathTraversal() throws Exception {
        Database db = new Database(tempDir.resolve("lifecycle-api.db").toString());
        db.init();
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("coord", "coord123", UserRole.COORDINATOR);
        new SqliteResourceRepository(db)
                .save(new Resource("BOAT-1", "Boat 1", ResourceType.BOAT, "Sector A", true, null));

        ApiServer server = new ApiServer(0, db);
        server.start();
        try {
            HttpClient client = HttpClient.newHttpClient();
            String token = login(client, server.port());
            UUID id = UUID.randomUUID();
            String payload = "{\"id\":\"" + id + "\",\"location\":\"Canal Road\",\"area\":\"Sector A\",\"householdSize\":4,\"need\":\"RESCUE\",\"email\":\"resident@example.com\"}";

            HttpResponse<String> created = post(client, server.port(), "/api/requests", payload);
            assertEquals(201, created.statusCode());
            HttpResponse<String> duplicate = post(client, server.port(), "/api/requests", payload);
            assertEquals(409, duplicate.statusCode());

            // Privacy: a ticket is not readable by anyone who lacks the owner email or staff role.
            HttpResponse<String> anonymousSingle = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/requests/" + id)).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(403, anonymousSingle.statusCode());

            HttpResponse<String> single = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/requests/" + id + "?email=resident@example.com")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, single.statusCode());
            assertTrue(single.body().contains(id.toString()));

            HttpResponse<String> missing = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/requests/" + UUID.randomUUID())).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(404, missing.statusCode());

            HttpResponse<String> assign = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/assign"))
                            .header("Content-Type", "application/json")
                            .header("Authorization", "Bearer " + token)
                            .POST(HttpRequest.BodyPublishers.ofString("{\"requestId\":\"" + id + "\",\"resourceId\":\"BOAT-1\"}"))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, assign.statusCode());

            HttpResponse<String> guestComplete = post(client, server.port(), "/api/requests/" + id + "/complete", "{}");
            assertEquals(401, guestComplete.statusCode());

            HttpResponse<String> completed = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/requests/" + id + "/complete"))
                            .header("Content-Type", "application/json")
                            .header("Authorization", "Bearer " + token)
                            .POST(HttpRequest.BodyPublishers.ofString("{}"))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, completed.statusCode());
            assertTrue(completed.body().contains("\"COMPLETED\""));
            assertTrue(new SqliteResourceRepository(db).findById("BOAT-1").orElseThrow().available());

            HttpResponse<String> traversal = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/../com/rahatrelay/web/Main.class"))
                            .GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertTrue(traversal.statusCode() == 400 || traversal.statusCode() == 404);
        } finally {
            server.stop();
        }
    }

    private String login(HttpClient client, int port) throws Exception {
        HttpResponse<String> response = post(client, port, "/api/login",
                "{\"username\":\"coord\",\"password\":\"coord123\"}");
        assertEquals(200, response.statusCode());
        return (String) JsonUtil.parseFlatObject(response.body()).get("token");
    }

    private HttpResponse<String> post(HttpClient client, int port, String path, String body) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }
}
