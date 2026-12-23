package com.rahatrelay.service;

import com.rahatrelay.fake.FakeClock;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.Donation;
import com.rahatrelay.model.NeedType;
import com.rahatrelay.model.RequestStatus;
import com.rahatrelay.model.RescueRequest;
import com.rahatrelay.repository.Database;
import com.rahatrelay.repository.SqliteAuditRepository;
import com.rahatrelay.repository.SqliteDonationRepository;
import com.rahatrelay.repository.SqliteRequestRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class ExpiryServiceTest {
    @TempDir
    Path tempDir;

    @Test
    void expiresOldDonationsAndStalePendingRequestsOnly() {
        Database db = new Database(tempDir.resolve("expiry.db").toString());
        db.init();
        FakeClock clock = new FakeClock(Instant.parse("2026-01-01T00:00:00Z"));
        SqliteDonationRepository donations = new SqliteDonationRepository(db);
        SqliteRequestRepository requests = new SqliteRequestRepository(db);
        AuditService audit = new AuditService(new SqliteAuditRepository(db), clock);
        ExpiryService service = new ExpiryService(donations, requests, clock, audit, new EventBus<>());

        donations.save(new Donation("D-EXPIRED", "Donor A", "Food", 10, 5,
                clock.now().minusSeconds(7200), clock.now().minusSeconds(60)));
        donations.save(new Donation("D-FRESH", "Donor B", "Food", 10, 10,
                clock.now().minusSeconds(60), clock.now().plusSeconds(3600)));

        UUID staleId = UUID.randomUUID();
        UUID freshId = UUID.randomUUID();
        UUID assignedId = UUID.randomUUID();
        requests.save(new RescueRequest(staleId, "Old Loc", "Sector A", 2, NeedType.FOOD,
                false, false, false, "", RequestStatus.PENDING, clock.now().minusSeconds(3600), null));
        requests.save(new RescueRequest(freshId, "New Loc", "Sector A", 2, NeedType.FOOD,
                false, false, false, "", RequestStatus.PENDING, clock.now().minusSeconds(60), null));
        requests.save(new RescueRequest(assignedId, "Assigned Loc", "Sector A", 2, NeedType.RESCUE,
                false, false, false, "", RequestStatus.ASSIGNED, clock.now().minusSeconds(7200), "BOAT-01"));

        assertEquals(1, service.expireDonations());
        assertEquals(1, service.expireOldPendingRequests(30));

        assertEquals(0, donations.findById("D-EXPIRED").orElseThrow().remainingBoxes());
        assertEquals(10, donations.findById("D-FRESH").orElseThrow().remainingBoxes());
        assertEquals(RequestStatus.EXPIRED, requests.findById(staleId.toString()).orElseThrow().status());
        assertEquals(RequestStatus.PENDING, requests.findById(freshId.toString()).orElseThrow().status());
        assertEquals(RequestStatus.ASSIGNED, requests.findById(assignedId.toString()).orElseThrow().status());
    }

    @Test
    void assessesAndSortsDonationsExpiringSoonFirst() {
        Instant now = Instant.parse("2026-01-01T12:00:00Z");
        Donation ok = new Donation("D-1", "A", "Food", 10, 10, now.minusSeconds(600), now.plusSeconds(5 * 3600));
        Donation expired = new Donation("D-2", "B", "Milk", 10, 10, now.minusSeconds(3600), now.minusSeconds(120));
        Donation soon = new Donation("D-3", "C", "Bread", 10, 10, now.minusSeconds(600), now.plusSeconds(45 * 60));

        assertEquals(ExpiryService.ExpiryStatus.OK, ExpiryService.assess(ok, now).status());
        assertEquals(ExpiryService.ExpiryStatus.EXPIRED, ExpiryService.assess(expired, now).status());
        assertEquals(ExpiryService.ExpiryStatus.EXPIRING_SOON, ExpiryService.assess(soon, now).status());

        var sorted = ExpiryService.sortDonationsByUrgency(java.util.List.of(ok, expired, soon), now);
        assertEquals(java.util.List.of("D-3", "D-1", "D-2"), sorted.stream().map(Donation::id).toList());
    }
}
