package com.rahatrelay.repository;

import com.rahatrelay.model.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class SqliteRepositoryTest {
    @TempDir
    Path tempDir;

    @Test
    void savesAndLoadsRequest() {
        Database db = new Database(tempDir.resolve("t.db").toString());
        db.init();
        SqliteRequestRepository repo = new SqliteRequestRepository(db);
        RescueRequest r = new RescueRequest(UUID.randomUUID(), "Street 1", "A", 4, NeedType.MEDICAL,
                true, false, false, "note", RequestStatus.PENDING, Instant.parse("2026-01-01T00:00:00Z"), null);
        repo.save(r);
        RescueRequest loaded = repo.findById(r.id().toString()).orElseThrow();
        assertEquals(r.location(), loaded.location());
        assertEquals(r.status(), loaded.status());
    }

    @Test
    void reserveIfAvailableIsAtomicCondition() {
        Database db = new Database(tempDir.resolve("t2.db").toString());
        db.init();
        SqliteResourceRepository repo = new SqliteResourceRepository(db);
        repo.save(new Resource("BOAT-1","Boat 1", ResourceType.BOAT, "A", true, null));

        assertTrue(repo.reserveIfAvailable("BOAT-1", "REQ-1"));
        assertFalse(repo.reserveIfAvailable("BOAT-1", "REQ-2")); // already reserved

        Resource after = repo.findById("BOAT-1").orElseThrow();
        assertFalse(after.available());
        assertEquals("REQ-1", after.assignedRequestId());
    }

    @Test
    void claimIfAvailableNeverGoesNegative() {
        Database db = new Database(tempDir.resolve("t3.db").toString());
        db.init();
        SqliteDonationRepository repo = new SqliteDonationRepository(db);
        repo.save(new Donation("DON-1","Donor","Food",20,20, Instant.parse("2026-01-01T00:00:00Z"), Instant.parse("2026-01-02T00:00:00Z")));

        Instant now = Instant.parse("2026-01-01T12:00:00Z");
        assertTrue(repo.claimIfAvailable("DON-1", 15, now));
        assertFalse(repo.claimIfAvailable("DON-1", 10, now)); // only 5 left
        assertTrue(repo.claimIfAvailable("DON-1", 5, now));
        assertFalse(repo.claimIfAvailable("DON-1", 1, Instant.parse("2026-01-03T00:00:00Z"))); // expired
        assertEquals(0, repo.findById("DON-1").orElseThrow().remainingBoxes());
    }
}
