package com.rahatrelay.service;

import com.rahatrelay.model.*;
import com.rahatrelay.repository.SqliteHomeRequestRepository;
import com.rahatrelay.repository.SqliteServiceListingRepository;

import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Provider marketplace + atomic home-service booking.
 * One ReentrantLock plus conditional SQL (INSERT ... WHERE NOT EXISTS / UPDATE ... WHERE status=?)
 * makes double-booking and concurrent status races impossible.
 */
public class HomeBookingService {
    public static class ConflictException extends RuntimeException {
        public ConflictException(String message) { super(message); }
    }
    public static class ForbiddenException extends RuntimeException {
        public ForbiddenException(String message) { super(message); }
    }
    public static class NotFoundException extends RuntimeException {
        public NotFoundException(String message) { super(message); }
    }

    private final SqliteServiceListingRepository listings;
    private final SqliteHomeRequestRepository bookings;
    private final AuditService audit;
    private final Clock clock;
    private final ReentrantLock lock = new ReentrantLock();

    public HomeBookingService(SqliteServiceListingRepository listings,
                              SqliteHomeRequestRepository bookings,
                              AuditService audit,
                              Clock clock) {
        this.listings = Objects.requireNonNull(listings);
        this.bookings = Objects.requireNonNull(bookings);
        this.audit = Objects.requireNonNull(audit);
        this.clock = clock != null ? clock : Instant::now;
    }

    public ServiceListing createListing(String username, String displayName,
                                        String category, String title, String description,
                                        String area, String phone, int pkrMin, int pkrMax,
                                        boolean autoApprove) {
        String cleanTitle = requireLength(title, 4, 90, "Service title");
        String cleanDesc = requireLength(description, 8, 500, "Description");
        String cleanArea = requireLength(area, 2, 80, "Area");
        String cleanPhone = requirePhone(phone);
        if (pkrMin < 100 || pkrMax > 5_000_000 || pkrMax < pkrMin) {
            throw new IllegalArgumentException("Price range must be between PKR 100 and 5,000,000 (max >= min).");
        }
        ListingCategory cat = ListingCategory.from(category);
        if ("ALL".equalsIgnoreCase(category)) throw new IllegalArgumentException("Choose a specific service category.");
        String providerName = (displayName == null || displayName.isBlank())
                ? GreetingService.displayNameFor(username, "") : displayName.trim();
        ServiceListing listing = new ServiceListing(
                "LST-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase(Locale.ROOT),
                username, providerName, cat, cleanTitle, cleanDesc, cleanArea, cleanPhone,
                pkrMin, pkrMax, autoApprove ? ListingStatus.APPROVED : ListingStatus.PENDING,
                clock.now());
        lock.lock();
        try {
            if (!listings.insertIfAbsent(listing)) throw new ConflictException("Listing already exists.");
            audit.record(username, "HOME_LISTING_CREATED",
                    "Created " + cat.name() + " listing " + listing.id() + " (" + listing.status() + ")");
            return listing;
        } finally {
            lock.unlock();
        }
    }

    public ServiceListing setListingStatus(String listingId, ListingStatus expected, ListingStatus target, String actor) {
        if (expected == target) throw new IllegalArgumentException("Status is already " + target);
        lock.lock();
        try {
            ServiceListing existing = listings.findById(listingId)
                    .orElseThrow(() -> new NotFoundException("Listing not found."));
            if (existing.status() != expected) {
                throw new ConflictException("Listing is " + existing.status() + ", not " + expected + ".");
            }
            if (!listings.casStatus(listingId, expected, target)) {
                throw new ConflictException("Listing status changed concurrently. Please refresh.");
            }
            ServiceListing updated = existing.withStatus(target);
            audit.record(actor, "HOME_LISTING_" + target.name(),
                    "Listing " + listingId + ": " + expected + " -> " + target);
            return updated;
        } finally {
            lock.unlock();
        }
    }

    public HomeServiceRequest book(UUID clientId, String listingId, String issue,
                                   String customerUsername, String customerName,
                                   String customerPhone, String customerEmail,
                                   String address, String preferredTime,
                                   int estimatedMin, int estimatedMax) {
        Objects.requireNonNull(clientId, "id");
        String cleanIssue = requireLength(issue, 3, 600, "Problem description");
        String cleanName = requireLength(customerName, 2, 80, "Your name");
        String cleanAddress = requireLength(address, 5, 240, "Address");
        String cleanPhone = customerPhone == null ? "" : customerPhone.trim();
        if (!cleanPhone.isEmpty() && cleanPhone.length() > 30) {
            throw new IllegalArgumentException("Phone number is too long.");
        }
        String cleanEmail = customerEmail == null ? "" : customerEmail.trim().toLowerCase(Locale.ROOT);
        if (!cleanEmail.isEmpty() && !cleanEmail.matches("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$")) {
            throw new IllegalArgumentException("Enter a valid email so you can track this booking.");
        }
        String cleanTime = preferredTime == null ? "" : preferredTime.trim();
        if (cleanTime.length() > 80) throw new IllegalArgumentException("Preferred time is too long.");
        if (estimatedMin < 0 || estimatedMax < estimatedMin) {
            throw new IllegalArgumentException("Invalid estimated cost range.");
        }

        lock.lock();
        try {
            ServiceListing listing = listings.findById(listingId)
                    .orElseThrow(() -> new NotFoundException("Service provider not found."));
            if (listing.status() != ListingStatus.APPROVED) {
                throw new ConflictException("This provider is not currently approved for bookings.");
            }
            var existing = bookings.findById(clientId);
            if (existing.isPresent()) {
                HomeServiceRequest prior = existing.get();
                if (!prior.listingId().equals(listingId)) {
                    throw new ConflictException("This booking ID was already used for another request.");
                }
                return prior; // Idempotent replay of the same client UUID.
            }
            HomeServiceRequest request = new HomeServiceRequest(
                    clientId, listingId, listing.category(), cleanIssue,
                    customerUsername, cleanName, cleanPhone, cleanEmail, cleanAddress, cleanTime,
                    estimatedMin, estimatedMax, BookingStatus.REQUESTED,
                    listing.providerUsername(), clock.now(), null, null);
            if (!bookings.insertIfNoActiveBooking(request)) {
                throw new ConflictException(
                        "This provider already has an active booking. Choose another provider or wait until it is completed.");
            }
            audit.record(customerUsername == null ? "guest" : customerUsername, "HOME_BOOKING_CREATED",
                    "Booked " + listing.id() + " (" + listing.category() + ") for " + cleanAddress);
            return request;
        } finally {
            lock.unlock();
        }
    }

    public HomeServiceRequest transition(UUID bookingId, BookingStatus expected, BookingStatus target,
                                         String actorUsername, UserRole actorRole) {
        lock.lock();
        try {
            HomeServiceRequest booking = bookings.findById(bookingId)
                    .orElseThrow(() -> new NotFoundException("Booking not found."));
            boolean admin = isCoordinatorOrAdmin(actorRole);
            boolean owner = actorUsername != null && actorUsername.equals(booking.providerUsername());
            boolean customer = actorUsername != null && actorUsername.equals(booking.customerUsername());
            if (target == BookingStatus.ACCEPTED && !owner && !admin) {
                throw new ForbiddenException("Only the assigned provider or a coordinator can accept this booking.");
            }
            if (target == BookingStatus.COMPLETED && !owner && !admin) {
                throw new ForbiddenException("Only the assigned provider or a coordinator can complete this booking.");
            }
            if (target == BookingStatus.CANCELLED && !owner && !customer && !admin) {
                throw new ForbiddenException("You cannot cancel this booking.");
            }
            if (!bookings.casStatus(bookingId, expected, target, clock.now())) {
                throw new ConflictException("Booking status changed concurrently. Please refresh.");
            }
            audit.record(actorUsername == null ? "guest" : actorUsername, "HOME_BOOKING_" + target.name(),
                    "Booking " + bookingId + ": " + expected + " -> " + target);
            return bookings.findById(bookingId).orElseThrow();
        } finally {
            lock.unlock();
        }
    }

    public List<HomeServiceRequest> visibleBookings(String username, UserRole role) {
        return visibleBookings(username, role, null);
    }

    public List<HomeServiceRequest> visibleBookings(String username, UserRole role, String email) {
        if (isCoordinatorOrAdmin(role)) return bookings.findAll();
        if (username != null && role == UserRole.PROVIDER) return bookings.findByProvider(username);
        if (username != null) return bookings.findByCustomer(username);
        // Guests: only their own bookings, matched by the email they booked with.
        if (email != null && !email.isBlank()) return bookings.findByCustomerEmail(email.trim());
        return List.of();
    }

    private static boolean isCoordinatorOrAdmin(UserRole role) {
        return role == UserRole.ADMIN || role == UserRole.AGENCY_ADMIN || role == UserRole.SUPER_ADMIN
                || role == UserRole.COORDINATOR;
    }

    private static String requireLength(String raw, int min, int max, String label) {
        String value = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
        if (value.length() < min || value.length() > max) {
            throw new IllegalArgumentException(label + " must be " + min + "–" + max + " characters.");
        }
        return value;
    }

    private static String requirePhone(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (!value.matches("[+0-9][0-9\\s-]{6,19}")) {
            throw new IllegalArgumentException("Enter a valid phone number (7–20 digits).");
        }
        return value;
    }
}
