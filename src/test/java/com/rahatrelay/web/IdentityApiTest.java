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

import static org.junit.jupiter.api.Assertions.*;

class IdentityApiTest {
    @TempDir
    Path tempDir;

    @Test
    void agencyAdminCanInviteCoordinatorAfterFakeOtpVerification() throws Exception {
        Database db = new Database(tempDir.resolve("identity-api.db").toString());
        db.init();
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("agency", "agency-admin-password", UserRole.AGENCY_ADMIN);
        ApiServer server = new ApiServer(0, db);
        server.start();
        try {
            HttpClient client = HttpClient.newHttpClient();
            String adminToken = login(client, server.port(), "agency", "agency-admin-password");
            HttpResponse<String> otpResponse = post(client, server.port(), "/api/auth/otp/request",
                    "{\"phone\":\"+923001234567\",\"purpose\":\"INVITATION\"}", null);
            assertEquals(201, otpResponse.statusCode());
            Map<String, Object> otp = JsonUtil.parseFlatObject(otpResponse.body());

            HttpResponse<String> inviteResponse = post(client, server.port(), "/api/invites",
                    "{\"role\":\"COORDINATOR\",\"expiryMinutes\":60}", adminToken);
            assertEquals(201, inviteResponse.statusCode());
            Map<String, Object> invitation = JsonUtil.parseFlatObject(inviteResponse.body());
            String badPasswordBody = "{\"token\":\"" + invitation.get("token") + "\"," +
                    "\"phone\":\"+923001234567\"," +
                    "\"challengeId\":\"" + otp.get("challengeId") + "\"," +
                    "\"code\":\"" + otp.get("demoCode") + "\"," +
                    "\"username\":\"new-coordinator\"," +
                    "\"password\":\"short\"}";
            HttpResponse<String> rejected = post(client, server.port(), "/api/invites/accept", badPasswordBody, null);
            assertEquals(400, rejected.statusCode());

            String acceptBody = "{\"token\":\"" + invitation.get("token") + "\"," +
                    "\"phone\":\"+923001234567\"," +
                    "\"challengeId\":\"" + otp.get("challengeId") + "\"," +
                    "\"code\":\"" + otp.get("demoCode") + "\"," +
                    "\"username\":\"new-coordinator\"," +
                    "\"password\":\"a-long-demo-password\"}";

            HttpResponse<String> accepted = post(client, server.port(), "/api/invites/accept", acceptBody, null);
            assertEquals(201, accepted.statusCode(), accepted.body());
            var user = new SqliteUserRepository(db).findByUsername("new-coordinator").orElseThrow();
            assertEquals(UserRole.COORDINATOR, user.role());
            assertEquals("demo-org", user.organizationId());

            HttpResponse<String> replay = post(client, server.port(), "/api/invites/accept", acceptBody, null);
            assertEquals(400, replay.statusCode());

            HttpResponse<String> preflight = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.port() + "/api/auth/otp/request"))
                            .method("OPTIONS", HttpRequest.BodyPublishers.noBody()).build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(204, preflight.statusCode());
        } finally {
            server.stop();
        }
    }

    private String login(HttpClient client, int port, String username, String password) throws Exception {
        HttpResponse<String> response = post(client, port, "/api/login",
                "{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}", null);
        assertEquals(200, response.statusCode());
        return (String) JsonUtil.parseFlatObject(response.body()).get("token");
    }

    private HttpResponse<String> post(HttpClient client, int port, String path, String body,
                                      String bearerToken) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(
                        URI.create("http://127.0.0.1:" + port + path))
                .header("Content-Type", "application/json");
        if (bearerToken != null) request.header("Authorization", "Bearer " + bearerToken);
        return client.send(request.POST(HttpRequest.BodyPublishers.ofString(body)).build(),
                HttpResponse.BodyHandlers.ofString());
    }
}
