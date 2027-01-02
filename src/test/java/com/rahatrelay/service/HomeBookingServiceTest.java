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

class HomeBookingServiceTest {
    @TempDir
    Path tempDir;

    private record Fixture(Database db, SqliteServiceListingRepository listings,
                           SqliteHomeRequestRepository bookings, HomeBookingService service,
                           ServiceListing pendingListing) {}

    private Fixture fixture(String name) {
        Database db = new Database(tempDir.resolve(name).toString());
        db.init();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        AuditService audit = new AuditService(new SqliteAuditRepository(db), new FakeClock(now));
        SqliteServiceListingRepository listings = new SqliteServiceListingRepository(db);
        SqliteHomeRequestRepository bookings = new SqliteHomeRequestRepository(db);
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("electrician", "electric123", "Raza Electrical", UserRole.PROVIDER);
        HomeBookingService service = new HomeBookingService(listings, bookings, audit, new FakeClock(now));
        ServiceListing pending = service.createListing("electrician", "Raza Electrical", "ELECTRICAL",
                "Certified socket and wiring repair", "Safe repair for home sockets and switches",
                "Sector A", "+923001112233", 800, 3000, false);
        return new Fixture(db, listings, bookings, service, pending);
    }

    @Test
    void listingCreationAndApprovalAreRoleControlledAndAudited() {
        Fixture f = fixture("approval.db");
        assertEquals(ListingStatus.PENDING, f.pendingListing().status());
        assertTrue(RolePermissions.allows(UserRole.PROVIDER, Permission.LISTINGS_CREATE));
        assertFalse(RolePermissions.allows(UserRole.PROVIDER, Permission.LISTINGS_APPROVE));
        assertTrue(RolePermissions.allows(UserRole.ADMIN, Permission.LISTINGS_APPROVE));

        ServiceListing approved = f.service().setListingStatus(f.pendingListing().id(),
                ListingStatus.PENDING, ListingStatus.APPROVED, "admin");
        assertEquals(ListingStatus.APPROVED, approved.status());
        assertThrows(HomeBookingService.ConflictException.class, () -> f.service().setListingStatus(
                f.pendingListing().id(), ListingStatus.PENDING, ListingStatus.APPROVED, "admin"));
        assertFalse(new AuditService(new SqliteAuditRepository(f.db), Instant::now).all().isEmpty());
    }

    @Test
    void cannotBookUnapprovedProvider() {
        Fixture f = fixture("unapproved.db");
        assertThrows(HomeBookingService.ConflictException.class, () -> book(f, UUID.randomUUID(), f.pendingListing().id()));
    }

    @Test
    void concurrentBookingsForSameProviderOnlyOneWins() throws Exception {
        Fixture f = fixture("double-book.db");
        f.service().setListingStatus(f.pendingListing().id(),
                ListingStatus.PENDING, ListingStatus.APPROVED, "admin");
        String listingId = f.pendingListing().id();

        int threads = 10;
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(threads);
        AtomicInteger wins = new AtomicInteger();
        AtomicInteger conflicts = new AtomicInteger();
        AtomicInteger unexpected = new AtomicInteger();

        for (int i = 0; i < threads; i++) {
            final UUID id = UUID.randomUUID();
            Thread t = new Thread(() -> {
                try {
                    start.await();
                    book(f, id, listingId);
                    wins.incrementAndGet();
                } catch (HomeBookingService.ConflictException expected) {
                    conflicts.incrementAndGet();
                } catch (Exception e) {
                    unexpected.incrementAndGet();
                } finally {
                    done.countDown();
                }
            });
            t.start();
        }
        start.countDown();
        done.await();

        assertEquals(1, wins.get(), "At most one active booking per provider");
        assertEquals(threads - 1, conflicts.get());
        assertEquals(0, unexpected.get());
        assertEquals(1, f.bookings().findAll().size());
    }

    @Test
    void duplicateClientUuidIsIdempotentAndStatusTransitionsAreCasProtected() {
        Fixture f = fixture("lifecycle.db");
        f.service().setListingStatus(f.pendingListing().id(),
                ListingStatus.PENDING, ListingStatus.APPROVED, "admin");
        UUID id = UUID.randomUUID();
        HomeServiceRequest first = book(f, id, f.pendingListing().id());
        assertEquals(BookingStatus.REQUESTED, first.status());
        assertEquals(first.id(), book(f, id, f.pendingListing().id()).id(), "Replay must be idempotent");

        HomeServiceRequest accepted = f.service().transition(id, BookingStatus.REQUESTED,
                BookingStatus.ACCEPTED, "electrician", UserRole.PROVIDER);
        assertEquals(BookingStatus.ACCEPTED, accepted.status());
        assertThrows(HomeBookingService.ForbiddenException.class, () -> f.service().transition(id,
                BookingStatus.ACCEPTED, BookingStatus.COMPLETED, "intruder", UserRole.RESIDENT));
        assertThrows(HomeBookingService.ConflictException.class, () -> f.service().transition(id,
                BookingStatus.REQUESTED, BookingStatus.ACCEPTED, "electrician", UserRole.PROVIDER));

        HomeServiceRequest completed = f.service().transition(id, BookingStatus.ACCEPTED,
                BookingStatus.COMPLETED, "electrician", UserRole.PROVIDER);
        assertEquals(BookingStatus.COMPLETED, completed.status());

        // Provider is free again once the job is completed.
        assertEquals(BookingStatus.REQUESTED, book(f, UUID.randomUUID(), f.pendingListing().id()).status());
    }

    private HomeServiceRequest book(Fixture f, UUID id, String listingId) {
        return f.service().book(id, listingId, "Socket sparks when fan is switched on",
                "resident", "Ayesha Khan", "+923009998877", "ayesha@example.com",
                "House 12, Street 4", "Tomorrow 11am", 1500, 3200);
    }
}
