package com.rahatrelay.service;

import com.rahatrelay.exception.DuplicateRequestException;
import com.rahatrelay.exception.StorageException;
import com.rahatrelay.fake.FakeClock;
import com.rahatrelay.fake.FakeNetwork;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.*;
import com.rahatrelay.repository.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

/** Regression coverage for the atomicity/CAS fixes in request, donation and invitation flows. */
class ConcurrencyRaceRegressionTest {
    @TempDir
    Path tempDir;

    private AuditService audit(Database db, Instant now) {
        return new AuditService(new SqliteAuditRepository(db), new FakeClock(now));
    }

    @Test
    void concurrentDuplicateSubmitKeepsFirstRowOnly() throws Exception {
        Database db = new Database(tempDir.resolve("dup-submit.db").toString());
        db.init();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        RequestService service = new RequestService(new SqliteRequestRepository(db), new FakeClock(now),
                new FakeNetwork(true), audit(db, now), new EventBus<>());
        UUID id = UUID.randomUUID();

        int threads = 8;
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(threads);
        AtomicInteger wins = new AtomicInteger();
        AtomicInteger duplicates = new AtomicInteger();
        AtomicInteger otherFailures = new AtomicInteger();

        for (int i = 0; i < threads; i++) {
            final String location = "Location " + i;
            Thread t = new Thread(() -> {
                try {
                    start.await();
                    service.submit(location, "Sector A", 3, NeedType.FOOD, false, false, false,
                            "", id, "WEB");
                    wins.incrementAndGet();
                } catch (DuplicateRequestException expected) {
                    duplicates.incrementAndGet();
                } catch (Exception e) {
                    otherFailures.incrementAndGet();
                } finally {
                    done.countDown();
                }
            });
            t.start();
        }
        start.countDown();
        done.await();

        assertEquals(1, wins.get());
        assertEquals(threads - 1, duplicates.get());
        assertEquals(0, otherFailures.get());
        SqliteRequestRepository repo = new SqliteRequestRepository(db);
        assertEquals(1, repo.findAll().size());
        assertEquals(RequestStatus.PENDING, repo.findById(id.toString()).orElseThrow().status());
    }

    @Test
    void expiryNeverOrphansAConcurrentAssignment() throws Exception {
        Database db = new Database(tempDir.resolve("expiry-race.db").toString());
        db.init();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        SqliteRequestRepository reqRepo = new SqliteRequestRepository(db);
        SqliteResourceRepository resRepo = new SqliteResourceRepository(db);
        AuditService audit = audit(db, now);
        AssignmentService assignment = new AssignmentService(reqRepo, resRepo, audit, new EventBus<>());
        ExpiryService expiry = new ExpiryService(new SqliteDonationRepository(db), reqRepo,
                new FakeClock(now), audit, new EventBus<>());

        for (int i = 0; i < 30; i++) {
            String reqId = UUID.randomUUID().toString();
            String resId = "BOAT-" + i;
            reqRepo.save(new RescueRequest(UUID.fromString(reqId), "River Rd", "A", 2, NeedType.RESCUE,
                    false, false, false, "", RequestStatus.PENDING, now.minusSeconds(3600), null));
            resRepo.save(new Resource(resId, "Boat " + i, ResourceType.BOAT, "A", true, null));

            CountDownLatch start = new CountDownLatch(1);
            CountDownLatch done = new CountDownLatch(2);
            AtomicInteger unexpected = new AtomicInteger();

            Thread expirer = new Thread(() -> {
                try {
                    start.await();
                    expiry.expireOldPendingRequests(30);
                } catch (Exception e) {
                    unexpected.incrementAndGet();
                } finally {
                    done.countDown();
                }
            });
            Thread assigner = new Thread(() -> {
                try {
                    start.await();
                    assignment.assign(reqId, resId, "coord");
                } catch (RuntimeException expectedWhenExpiryWins) {
                    // AssignmentConflictException / ResourceUnavailableException are expected races.
                } catch (Exception e) {
                    unexpected.incrementAndGet();
                } finally {
                    done.countDown();
                }
            });
            expirer.start();
            assigner.start();
            start.countDown();
            done.await();

            assertEquals(0, unexpected.get());
            RescueRequest req = reqRepo.findById(reqId).orElseThrow();
            Resource res = resRepo.findById(resId).orElseThrow();
            if (req.status() == RequestStatus.EXPIRED) {
                assertTrue(res.available(), "Expired request must never hold a reserved resource");
                assertNull(res.assignedRequestId());
            } else if (req.status() == RequestStatus.ASSIGNED) {
                assertFalse(res.available());
                assertEquals(reqId, res.assignedRequestId());
            } else {
                fail("Unexpected status: " + req.status());
            }
        }
    }

    @Test
    void claimNeverLosesItsDeductionToExpirySweep() throws Exception {
        Database db = new Database(tempDir.resolve("claim-race.db").toString());
        db.init();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        SqliteDonationRepository donationRepo = new SqliteDonationRepository(db);
        AuditService audit = audit(db, now);
        FoodClaimService claims = new FoodClaimService(donationRepo, audit, new EventBus<>(), new FakeClock(now));
        ExpiryService expiry = new ExpiryService(donationRepo, new SqliteRequestRepository(db),
                new FakeClock(now), audit, new EventBus<>());

        for (int i = 0; i < 20; i++) {
            donationRepo.save(new Donation("D-RACE", "Donor", "Food", 10, 10,
                    now.minusSeconds(3600), now.minusSeconds(1)));
            CountDownLatch start = new CountDownLatch(1);
            CountDownLatch done = new CountDownLatch(2);
            AtomicInteger claimWon = new AtomicInteger();
            AtomicInteger unexpected = new AtomicInteger();

            Thread claimer = new Thread(() -> {
                try {
                    start.await();
                    if (claims.claim("D-RACE", 3, "coord")) claimWon.incrementAndGet();
                } catch (RuntimeException expectedWhenExpiryWins) {
                    // ResourceUnavailableException when the expiry sweep won the race.
                } catch (Exception e) {
                    unexpected.incrementAndGet();
                } finally {
                    done.countDown();
                }
            });
            Thread expirer = new Thread(() -> {
                try {
                    start.await();
                    expiry.expireDonations();
                } catch (Exception e) {
                    unexpected.incrementAndGet();
                } finally {
                    done.countDown();
                }
            });
            claimer.start();
            expirer.start();
            start.countDown();
            done.await();

            assertEquals(0, unexpected.get());
            int remaining = donationRepo.findById("D-RACE").orElseThrow().remainingBoxes();
            if (claimWon.get() == 1) {
                assertEquals(7, remaining, "Claim deduction must not be overwritten by expiry");
            } else {
                assertEquals(0, remaining, "Expired batch must have zero remaining boxes");
            }
        }
    }

    @Test
    void concurrentInvitationAcceptIsSerializedWithoutSqliteBusy() throws Exception {
        Database db = new Database(tempDir.resolve("invite-race.db").toString());
        db.init();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("admin", "admin123", UserRole.ADMIN);
        InvitationService service = new InvitationService(new SqliteInvitationRepository(db), new PasswordHasher());
        var invite = service.create("demo-org", "demo-district", UserRole.COORDINATOR, "admin", Duration.ofHours(1));

        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(2);
        AtomicInteger wins = new AtomicInteger();
        AtomicInteger rejected = new AtomicInteger();
        AtomicInteger storageErrors = new AtomicInteger();

        for (int i = 0; i < 2; i++) {
            final String username = "coord-" + i;
            Thread t = new Thread(() -> {
                try {
                    start.await();
                    service.accept(invite.token(), username, "+923001234567",
                            "a-long-demo-password", now);
                    wins.incrementAndGet();
                } catch (StorageException e) {
                    storageErrors.incrementAndGet();
                } catch (IllegalArgumentException expected) {
                    rejected.incrementAndGet();
                } catch (Exception e) {
                    storageErrors.incrementAndGet();
                } finally {
                    done.countDown();
                }
            });
            t.start();
        }
        start.countDown();
        done.await();

        assertEquals(1, wins.get());
        assertEquals(1, rejected.get());
        assertEquals(0, storageErrors.get(), "BEGIN IMMEDIATE must prevent SQLITE_BUSY lock-upgrade errors");
    }
}
