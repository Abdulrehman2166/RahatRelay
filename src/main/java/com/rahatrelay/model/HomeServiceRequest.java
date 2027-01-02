package com.rahatrelay.model;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** Immutable booking of an approved provider for a daily-life home problem. */
public record HomeServiceRequest(
        UUID id,
        String listingId,
        ListingCategory category,
        String issue,
        String customerUsername,
        String customerName,
        String customerPhone,
        String customerEmail,
        String address,
        String preferredTime,
        int estimatedPkrMin,
        int estimatedPkrMax,
        BookingStatus status,
        String providerUsername,
        Instant createdAt,
        Instant acceptedAt,
        Instant completedAt
) {
    public HomeServiceRequest {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(listingId, "listingId");
        Objects.requireNonNull(category, "category");
        Objects.requireNonNull(status, "status");
        Objects.requireNonNull(providerUsername, "providerUsername");
    }

    public boolean isActive() {
        return status == BookingStatus.REQUESTED || status == BookingStatus.ACCEPTED;
    }
}
