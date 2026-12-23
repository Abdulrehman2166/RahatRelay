package com.rahatrelay.repository;

import com.rahatrelay.model.UserRole;
import com.rahatrelay.service.AuthService;
import com.rahatrelay.service.PasswordHasher;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;

import static org.junit.jupiter.api.Assertions.*;

class SqliteSessionRepositoryTest {
    @TempDir
    Path tempDir;

    @Test
    void persistsHashedSessionAcrossRepositoryInstancesAndRevokesIt() {
        Database db = new Database(tempDir.resolve("sessions.db").toString());
        db.init();
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("coord", "coord123", UserRole.COORDINATOR);
        Instant now = Instant.parse("2026-12-17T00:00:00Z");
        String token = "opaque-session-token";

        new SqliteSessionRepository(db).create(token, "coord", now, Duration.ofHours(8));
        SqliteSessionRepository restartedRepository = new SqliteSessionRepository(db);
        var found = restartedRepository.findActive(token, now.plusSeconds(60), Duration.ofHours(8));

        assertTrue(found.isPresent());
        assertEquals(UserRole.COORDINATOR, found.orElseThrow().role());
        restartedRepository.revoke(token, now.plusSeconds(120));
        assertTrue(restartedRepository.findActive(token, now.plusSeconds(180), Duration.ofHours(8)).isEmpty());
    }

    @Test
    void doesNotReturnExpiredSessions() {
        Database db = new Database(tempDir.resolve("expired-sessions.db").toString());
        db.init();
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("coord", "coord123", UserRole.COORDINATOR);
        Instant now = Instant.parse("2026-12-17T00:00:00Z");
        SqliteSessionRepository sessions = new SqliteSessionRepository(db);
        sessions.create("expired-token", "coord", now, Duration.ofMinutes(1));

        assertTrue(sessions.findActive("expired-token", now.plusSeconds(61), Duration.ofHours(8)).isEmpty());
    }
}
