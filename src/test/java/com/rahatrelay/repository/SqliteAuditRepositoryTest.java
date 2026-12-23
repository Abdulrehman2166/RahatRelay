package com.rahatrelay.repository;

import com.rahatrelay.model.AuditEvent;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class SqliteAuditRepositoryTest {
    @TempDir
    Path tempDir;

    @Test
    void verifiesAppendedHashChainAndDetectsTamperedRecord() throws Exception {
        Database db = new Database(tempDir.resolve("audit.db").toString());
        db.init();
        SqliteAuditRepository repo = new SqliteAuditRepository(db);
        UUID firstId = UUID.randomUUID();
        repo.append(new AuditEvent(firstId, Instant.parse("2026-01-01T00:00:00Z"),
                "coord", "REQUEST_SUBMITTED", "Request one"));
        repo.append(new AuditEvent(UUID.randomUUID(), Instant.parse("2026-01-01T00:00:01Z"),
                "coord", "ASSIGNED", "Request assigned"));

        var verified = repo.verifyIntegrity();
        assertTrue(verified.valid());
        assertEquals(2, verified.totalRecords());
        assertNull(verified.brokenAtId());

        try (Connection c = db.connect();
             PreparedStatement ps = c.prepareStatement("UPDATE audit_events SET details=? WHERE id=?")) {
            ps.setString(1, "tampered detail");
            ps.setString(2, firstId.toString());
            assertEquals(1, ps.executeUpdate());
        }

        var tampered = repo.verifyIntegrity();
        assertFalse(tampered.valid());
        assertEquals(firstId.toString(), tampered.brokenAtId());
    }

    @Test
    void migrationBackfillsExistingAuditRowsIntoAValidChain() throws Exception {
        Database db = new Database(tempDir.resolve("legacy-audit.db").toString());
        try (Connection c = db.connect();
             var statement = c.createStatement()) {
            statement.executeUpdate("CREATE TABLE audit_events(id TEXT PRIMARY KEY,at TEXT NOT NULL," +
                    "actor TEXT NOT NULL,action TEXT NOT NULL,details TEXT NOT NULL)");
            statement.executeUpdate("INSERT INTO audit_events(id,at,actor,action,details) VALUES(" +
                    "'legacy-id','2026-01-01T00:00:00Z','legacy-user','LEGACY_ACTION','kept')");
        }

        db.init();

        var verification = new SqliteAuditRepository(db).verifyIntegrity();
        assertTrue(verification.valid(), verification.message());
        assertEquals(1, verification.totalRecords());
    }
}
