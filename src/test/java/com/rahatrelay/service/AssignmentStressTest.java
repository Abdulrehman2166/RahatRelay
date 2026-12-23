package com.rahatrelay.service;

import com.rahatrelay.fake.FakeClock;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.*;
import com.rahatrelay.repository.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class AssignmentStressTest {
    @TempDir
    Path tempDir;

    @Test
    void concurrentAssignmentsForSameRequest_onlyOneResourceIsReserved() throws Exception {
        Database db = new Database(tempDir.resolve("one-request.db").toString());
        db.init();
        SqliteRequestRepository reqRepo = new SqliteRequestRepository(db);
        SqliteResourceRepository resRepo = new SqliteResourceRepository(db);
        AuditService audit = new AuditService(
                new SqliteAuditRepository(db),
                new FakeClock(Instant.parse("2026-01-01T00:00:00Z")));
        AssignmentService service = new AssignmentService(reqRepo, resRepo, audit, new EventBus<>());

        UUID requestId = UUID.randomUUID();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        reqRepo.save(new RescueRequest(requestId, "L1", "A", 2, NeedType.RESCUE,
                false, false, false, "", RequestStatus.PENDING, now, null));
        resRepo.save(new Resource("BOAT-1", "Boat 1", ResourceType.BOAT, "A", true, null));
        resRepo.save(new Resource("BOAT-2", "Boat 2", ResourceType.BOAT, "A", true, null));

        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(2);
        AtomicInteger wins = new AtomicInteger();
        AtomicInteger conflicts = new AtomicInteger();
        Runnable assign = () -> {
            try {
                start.await();
                String resourceId = Thread.currentThread().getName();
                service.assign(requestId.toString(), resourceId, "coord");
                wins.incrementAndGet();
            } catch (Exception expectedConflict) {
                conflicts.incrementAndGet();
            } finally {
                done.countDown();
            }
        };
        Thread first = new Thread(assign, "BOAT-1");
        Thread second = new Thread(assign, "BOAT-2");
        first.start();
        second.start();
        start.countDown();
        done.await();

        assertEquals(1, wins.get());
        assertEquals(1, conflicts.get());
        long reserved = resRepo.findAll().stream().filter(r -> !r.available()).count();
        assertEquals(1, reserved);
        RescueRequest assigned = reqRepo.findById(requestId.toString()).orElseThrow();
        assertEquals(RequestStatus.ASSIGNED, assigned.status());
        assertEquals(requestId.toString(),
                resRepo.findById(assigned.assignedResourceId()).orElseThrow().assignedRequestId());
    }

    @Test
    void twoThreadsReserveOneBoat_onlyOneWins() throws Exception {
        Database db = new Database(tempDir.resolve("stress.db").toString());
        db.init();
        SqliteRequestRepository reqRepo = new SqliteRequestRepository(db);
        SqliteResourceRepository resRepo = new SqliteResourceRepository(db);
        SqliteAuditRepository auditRepo = new SqliteAuditRepository(db);
        AuditService audit = new AuditService(auditRepo, new FakeClock(Instant.parse("2026-01-01T00:00:00Z")));
        EventBus<String> bus = new EventBus<>();
        AssignmentService service = new AssignmentService(reqRepo, resRepo, audit, bus);

        UUID req1 = UUID.randomUUID();
        UUID req2 = UUID.randomUUID();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        reqRepo.save(new RescueRequest(req1, "L1", "A", 2, NeedType.RESCUE, false,false,false,"", RequestStatus.PENDING, now, null));
        reqRepo.save(new RescueRequest(req2, "L2", "A", 2, NeedType.RESCUE, false,false,false,"", RequestStatus.PENDING, now, null));
        resRepo.save(new Resource("BOAT-1","Boat 1", ResourceType.BOAT, "A", true, null));

        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(2);
        AtomicInteger wins = new AtomicInteger();
        AtomicInteger conflicts = new AtomicInteger();

        Runnable r1 = () -> {
            try { start.await();
                service.assign(req1.toString(), "BOAT-1", "coord");
                wins.incrementAndGet();
            } catch (Exception e) { conflicts.incrementAndGet(); }
            finally { done.countDown(); }
        };
        Runnable r2 = () -> {
            try { start.await();
                service.assign(req2.toString(), "BOAT-1", "coord");
                wins.incrementAndGet();
            } catch (Exception e) { conflicts.incrementAndGet(); }
            finally { done.countDown(); }
        };

        Thread t1 = new Thread(r1, "assign-1");
        Thread t2 = new Thread(r2, "assign-2");
        t1.start(); t2.start();
        start.countDown();
        done.await();

        assertEquals(1, wins.get(), "Exactly one assignment should win");
        assertEquals(1, conflicts.get(), "Exactly one assignment should conflict");
        Resource boat = resRepo.findById("BOAT-1").orElseThrow();
        assertFalse(boat.available());
        // The winning request is assigned; the other remains pending.
        long assignedCount = reqRepo.findAll().stream().filter(r -> r.status() == RequestStatus.ASSIGNED).count();
        long pendingCount = reqRepo.findAll().stream().filter(r -> r.status() == RequestStatus.PENDING).count();
        assertEquals(1, assignedCount);
        assertEquals(1, pendingCount);
    }

    @Test
    void completeReleasesResourceAndRejectsDuplicateCompletion() throws Exception {
        Database db = new Database(tempDir.resolve("complete.db").toString());
        db.init();
        SqliteRequestRepository reqRepo = new SqliteRequestRepository(db);
        SqliteResourceRepository resRepo = new SqliteResourceRepository(db);
        AuditService audit = new AuditService(
                new SqliteAuditRepository(db),
                new FakeClock(Instant.parse("2026-01-01T00:00:00Z")));
        AssignmentService service = new AssignmentService(reqRepo, resRepo, audit, new EventBus<>());

        UUID reqId = UUID.randomUUID();
        reqRepo.save(new RescueRequest(reqId, "Main Rd", "Sector A", 3, NeedType.RESCUE,
                false, false, false, "", RequestStatus.PENDING, Instant.parse("2026-01-01T00:00:00Z"), null));
        resRepo.save(new Resource("BOAT-1", "Boat 1", ResourceType.BOAT, "Sector A", true, null));

        assertTrue(service.assign(reqId.toString(), "BOAT-1", "coord"));
        assertFalse(resRepo.findById("BOAT-1").orElseThrow().available());

        assertTrue(service.complete(reqId.toString(), "coord"));
        assertEquals(RequestStatus.COMPLETED, reqRepo.findById(reqId.toString()).orElseThrow().status());
        assertTrue(resRepo.findById("BOAT-1").orElseThrow().available());
        assertNull(resRepo.findById("BOAT-1").orElseThrow().assignedRequestId());

        assertThrows(RuntimeException.class, () -> service.complete(reqId.toString(), "coord"));
    }
}
