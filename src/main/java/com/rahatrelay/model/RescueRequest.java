package com.rahatrelay.model;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** Immutable rescue request ticket. */
public record RescueRequest(
        UUID id,
        String location,
        String area,
        int householdSize,
        NeedType need,
        boolean medical,
        boolean children,
        boolean elderly,
        String notes,
        RequestStatus status,
        Instant createdAt,
        String assignedResourceId
) {
    public RescueRequest {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(location, "location");
        Objects.requireNonNull(area, "area");
        Objects.requireNonNull(need, "need");
        Objects.requireNonNull(status, "status");
        Objects.requireNonNull(createdAt, "createdAt");
        if (location.isBlank()) throw new IllegalArgumentException("location required");
        if (householdSize < 1 || householdSize > 30) throw new IllegalArgumentException("householdSize 1-30");
    }

    public int priorityScore(Instant now) {
        int score = 0;
        if (medical) score += 100;
        if (children) score += 25;
        if (elderly) score += 25;
        score += Math.min(30, householdSize * 2);
        long waitMinutes = Math.max(0, java.time.Duration.between(createdAt, now).toMinutes());
        score += (int) Math.min(20, waitMinutes); // capped so old requests don't grow forever
        if (status == RequestStatus.QUEUED_OFFLINE) score += 5;
        return score;
    }

    public RescueRequest withStatus(RequestStatus newStatus, String resourceId) {
        return new RescueRequest(id, location, area, householdSize, need, medical, children, elderly, notes, newStatus, createdAt, resourceId);
    }
}
