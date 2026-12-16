package com.rahatrelay.sync;

import com.rahatrelay.fake.FakeClock;
import com.rahatrelay.fake.FakeNetwork;
import com.rahatrelay.model.*;
import com.rahatrelay.repository.*;
import com.rahatrelay.service.AuditService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class OfflineSyncServiceTest {
    @TempDir
    Path tempDir;

    @Test
    void syncsWhenOnline_andRejectsDuplicatesByUuid() {
        Database db = new Database(tempDir.resolve("sync.db").toString());
        db.init();
        SqliteRequestRepository repo = new SqliteRequestRepository(db);
        FakeNetwork net = new FakeNetwork(false);
        AuditService audit = new AuditService(new SqliteAuditRepository(db), new FakeClock(Instant.parse("2026-01-01T00:00:00Z")));
        OfflineSyncService sync = new OfflineSyncService(repo, net, audit);

        UUID id = UUID.randomUUID();
        RescueRequest r = new RescueRequest(id, "Loc", "A", 3, NeedType.FOOD, false,false,false,"", RequestStatus.QUEUED_OFFLINE, Instant.parse("2026-01-01T00:00:00Z"), null);
        sync.enqueue(r);
        sync.enqueue(r); // duplicate same UUID

        assertEquals(0, sync.syncPending()); // offline
        net.setOnline(true);
        int synced = sync.syncPending();
        assertTrue(synced >= 1);
        assertEquals(1, repo.findAll().size(), "Duplicate UUID must not create a second row");
    }
}
