package com.rahatrelay.service;

import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.Donation;
import com.rahatrelay.model.RequestStatus;
import com.rahatrelay.model.RescueRequest;
import com.rahatrelay.repository.SqliteDonationRepository;
import com.rahatrelay.repository.SqliteRequestRepository;

import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;

/** Marks expired donations/requests and assesses shelf-life urgency for dispatch sorting. */
public class ExpiryService {
    public static final Duration EXPIRING_SOON_WINDOW = Duration.ofHours(2);

    public enum ExpiryStatus {
        EXPIRING_SOON(0),
        OK(1),
        EXPIRED(2);

        private final int sortOrder;
        ExpiryStatus(int sortOrder) { this.sortOrder = sortOrder; }
        public int sortOrder() { return sortOrder; }
    }

    public record ExpiryAssessment(
            ExpiryStatus status,
            long remainingSeconds,
            long remainingMinutes,
            String remainingLabel
    ) {}

    private final SqliteDonationRepository donations;
    private final SqliteRequestRepository requests;
    private final Clock clock;
    private final AuditService audit;
    private final EventBus<String> events;

    public ExpiryService(SqliteDonationRepository donations, SqliteRequestRepository requests,
                         Clock clock, AuditService audit, EventBus<String> events) {
        this.donations = donations;
        this.requests = requests;
        this.clock = clock;
        this.audit = audit;
        this.events = events;
    }

    public ExpiryAssessment assess(Donation donation) {
        return assess(donation, clock.now());
    }

    public static ExpiryAssessment assess(Donation donation, Instant now) {
        long seconds = Duration.between(now, donation.expiresAt()).getSeconds();
        if (donation.isExpired(now) || seconds <= 0) {
            long agoMinutes = Math.max(0L, Math.abs(seconds) / 60L);
            String label = agoMinutes >= 60
                    ? "Expired " + (agoMinutes / 60) + "h " + (agoMinutes % 60) + "m ago"
                    : (agoMinutes == 0 ? "Expired just now" : "Expired " + agoMinutes + "m ago");
            return new ExpiryAssessment(ExpiryStatus.EXPIRED, 0L, 0L, label);
        }
        long minutes = Math.max(1L, (seconds + 59L) / 60L);
        String label = formatRemaining(minutes);
        ExpiryStatus status = seconds <= EXPIRING_SOON_WINDOW.getSeconds()
                ? ExpiryStatus.EXPIRING_SOON
                : ExpiryStatus.OK;
        return new ExpiryAssessment(status, seconds, minutes, label);
    }

    public List<Donation> sortDonationsByUrgency(List<Donation> list) {
        return sortDonationsByUrgency(list, clock.now());
    }

    public static List<Donation> sortDonationsByUrgency(List<Donation> list, Instant now) {
        return list.stream()
                .sorted(Comparator
                        .comparingInt((Donation d) -> assess(d, now).status().sortOrder())
                        .thenComparing(Donation::expiresAt)
                        .thenComparing(Donation::id))
                .toList();
    }

    private static String formatRemaining(long minutes) {
        if (minutes < 60) return minutes + "m left";
        long hours = minutes / 60;
        long rem = minutes % 60;
        return rem == 0 ? (hours + "h left") : (hours + "h " + rem + "m left");
    }

    public int expireDonations() {
        int count = 0;
        Instant now = clock.now();
        for (Donation d : donations.findAll()) {
            if (d.remainingBoxes() > 0 && d.isExpired(now)
                    && donations.expireIfUnclaimed(d.id(), now)) {
                // Conditional CAS prevents overwriting a concurrent claim with stale remaining_boxes.
                audit.record("system", "DONATION_EXPIRED", d.id());
                events.publish("donation.expired:" + d.id());
                count++;
            }
        }
        return count;
    }

    public int expireOldPendingRequests(long maxAgeMinutes) {
        int count = 0;
        Instant now = clock.now();
        for (RescueRequest r : requests.findAll()) {
            if (r.status() == RequestStatus.PENDING) {
                long age = java.time.Duration.between(r.createdAt(), now).toMinutes();
                if (age > maxAgeMinutes
                        && requests.casStatus(r.id().toString(), RequestStatus.PENDING,
                                RequestStatus.EXPIRED, r.assignedResourceId())) {
                    // Conditional CAS prevents orphaning a resource reserved between findAll() and here.
                    audit.record("system", "REQUEST_EXPIRED", r.id().toString());
                    events.publish("request.expired:" + r.id());
                    count++;
                }
            }
        }
        return count;
    }
}
