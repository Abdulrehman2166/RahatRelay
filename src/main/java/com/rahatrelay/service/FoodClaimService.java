package com.rahatrelay.service;

import com.rahatrelay.exception.ResourceUnavailableException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.Donation;
import com.rahatrelay.repository.SqliteDonationRepository;

import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Claims food boxes safely. Uses per-donation lock + expiry guard + atomic SQL conditional update.
 */
public class FoodClaimService {
    private final SqliteDonationRepository donations;
    private final AuditService audit;
    private final EventBus<String> events;
    private final Clock clock;
    private final Map<String, ReentrantLock> locks = new ConcurrentHashMap<>();

    public FoodClaimService(SqliteDonationRepository donations, AuditService audit, EventBus<String> events) {
        this(donations, audit, events, audit != null ? audit.clock() : Instant::now);
    }

    public FoodClaimService(SqliteDonationRepository donations, AuditService audit, EventBus<String> events, Clock clock) {
        this.donations = donations;
        this.audit = audit;
        this.events = events;
        this.clock = clock != null ? clock : Instant::now;
    }

    public boolean claim(String donationId, int boxes, String actor) {
        return claim(donationId, boxes, actor, null, null);
    }

    /**
     * Claims food or essential items for delivery to an affected flood sector or shelter.
     */
    public boolean claim(String donationId, int boxes, String actor, String targetArea, String recipientNote) {
        if (boxes <= 0) throw new ValidationException("boxes must be > 0");
        donations.findById(donationId).orElseThrow(() -> new ValidationException("Donation not found"));

        ReentrantLock lock = locks.computeIfAbsent(donationId, k -> new ReentrantLock());
        boolean locked = false;
        try {
            locked = lock.tryLock(2, TimeUnit.SECONDS);
            if (!locked) throw new ResourceUnavailableException("Donation is busy, try again");

            Donation latest = donations.findById(donationId)
                    .orElseThrow(() -> new ValidationException("Donation not found"));
            Instant now = clock.now();
            if (latest.isExpired(now) || !latest.expiresAt().isAfter(now)) {
                audit.record(actor, "CLAIM_EXPIRED_REJECTED", "Expired donation " + donationId);
                throw new ResourceUnavailableException("Cannot claim expired donation batch: " + donationId);
            }

            boolean ok = donations.claimIfAvailable(donationId, boxes, now);
            if (!ok) {
                audit.record(actor, "CLAIM_CONFLICT", "Not enough boxes in " + donationId);
                throw new ResourceUnavailableException("Not enough boxes remaining");
            }
            String areaClean = targetArea == null ? "" : targetArea.trim();
            String noteClean = recipientNote == null ? "" : recipientNote.trim();
            StringBuilder details = new StringBuilder("Claimed ").append(boxes).append(" from ").append(donationId);
            if (!areaClean.isBlank()) {
                details.append(" -> Sent to ").append(areaClean);
            }
            if (!noteClean.isBlank()) {
                details.append(" (").append(noteClean).append(")");
            }
            audit.record(actor, "FOOD_CLAIMED", details.toString());
            events.publish("donation.claimed:" + donationId + ":" + boxes + (areaClean.isBlank() ? "" : ":" + areaClean));
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResourceUnavailableException("Claim interrupted");
        } finally {
            if (locked) lock.unlock();
        }
    }
}
