package com.rahatrelay.service;

import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.Donation;
import com.rahatrelay.model.RequestStatus;
import com.rahatrelay.model.RescueRequest;
import com.rahatrelay.repository.SqliteDonationRepository;
import com.rahatrelay.repository.SqliteRequestRepository;

import java.util.List;

/** Marks expired donations/requests. Simple and explicit. */
public class ExpiryService {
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

    public int expireDonations() {
        int count = 0;
        List<Donation> all = donations.findAll();
        for (Donation d : all) {
            if (d.remainingBoxes() > 0 && d.isExpired(clock.now())) {
                // mark as expired by setting remaining to 0 (simple rule for demo)
                donations.save(new Donation(d.id(), d.donorName(), d.category(), d.totalBoxes(), 0, d.preparedAt(), d.expiresAt()));
                audit.record("system", "DONATION_EXPIRED", d.id());
                events.publish("donation.expired:" + d.id());
                count++;
            }
        }
        return count;
    }

    public int expireOldPendingRequests(long maxAgeMinutes) {
        int count = 0;
        for (RescueRequest r : requests.findAll()) {
            if (r.status() == RequestStatus.PENDING) {
                long age = java.time.Duration.between(r.createdAt(), clock.now()).toMinutes();
                if (age > maxAgeMinutes) {
                    requests.save(r.withStatus(RequestStatus.EXPIRED, r.assignedResourceId()));
                    audit.record("system", "REQUEST_EXPIRED", r.id().toString());
                    events.publish("request.expired:" + r.id());
                    count++;
                }
            }
        }
        return count;
    }
}
