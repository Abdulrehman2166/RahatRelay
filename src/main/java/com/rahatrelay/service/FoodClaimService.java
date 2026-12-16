package com.rahatrelay.service;

import com.rahatrelay.exception.ResourceUnavailableException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.Donation;
import com.rahatrelay.repository.SqliteDonationRepository;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Claims food boxes safely. Uses per-donation lock + atomic SQL conditional update.
 */
public class FoodClaimService {
    private final SqliteDonationRepository donations;
    private final AuditService audit;
    private final EventBus<String> events;
    private final Map<String, ReentrantLock> locks = new ConcurrentHashMap<>();

    public FoodClaimService(SqliteDonationRepository donations, AuditService audit, EventBus<String> events) {
        this.donations = donations;
        this.audit = audit;
        this.events = events;
    }

    public boolean claim(String donationId, int boxes, String actor) {
        if (boxes <= 0) throw new ValidationException("boxes must be > 0");
        Donation d = donations.findById(donationId).orElseThrow(() -> new ValidationException("Donation not found"));

        ReentrantLock lock = locks.computeIfAbsent(donationId, k -> new ReentrantLock());
        boolean locked = false;
        try {
            locked = lock.tryLock(2, TimeUnit.SECONDS);
            if (!locked) throw new ResourceUnavailableException("Donation is busy, try again");

            boolean ok = donations.claimIfAvailable(donationId, boxes);
            if (!ok) {
                audit.record(actor, "CLAIM_CONFLICT", "Not enough boxes in " + donationId);
                throw new ResourceUnavailableException("Not enough boxes remaining");
            }
            audit.record(actor, "FOOD_CLAIMED", "Claimed " + boxes + " from " + donationId);
            events.publish("donation.claimed:" + donationId + ":" + boxes);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResourceUnavailableException("Claim interrupted");
        } finally {
            if (locked) lock.unlock();
        }
    }
}
