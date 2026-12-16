package com.rahatrelay.service;

import com.rahatrelay.fake.FakeClock;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.Donation;
import com.rahatrelay.repository.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class FoodClaimStressTest {
    @TempDir
    Path tempDir;

    @Test
    void twoCharitiesClaim20Boxes_neverOversold() throws Exception {
        Database db = new Database(tempDir.resolve("food.db").toString());
        db.init();
        SqliteDonationRepository repo = new SqliteDonationRepository(db);
        SqliteAuditRepository auditRepo = new SqliteAuditRepository(db);
        AuditService audit = new AuditService(auditRepo, new FakeClock(Instant.parse("2026-01-01T00:00:00Z")));
        FoodClaimService service = new FoodClaimService(repo, audit, new EventBus<String>());

        repo.save(new Donation("DON-1", "Donor", "Food", 20, 20,
                Instant.parse("2026-01-01T00:00:00Z"), Instant.parse("2026-01-02T00:00:00Z")));

        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(2);
        AtomicInteger wins = new AtomicInteger();

        Runnable r = () -> {
            try {
                start.await();
                service.claim("DON-1", 20, "charity");
                wins.incrementAndGet();
            } catch (Exception ignored) {
                // expected for the loser
            } finally { done.countDown(); }
        };

        Thread t1 = new Thread(r, "charity-1");
        Thread t2 = new Thread(r, "charity-2");
        t1.start(); t2.start();
        start.countDown();
        done.await();

        assertEquals(1, wins.get(), "Only one charity can claim the same 20 boxes");
        assertEquals(0, repo.findById("DON-1").orElseThrow().remainingBoxes());
    }
}
