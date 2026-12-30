package com.rahatrelay.model;

import java.time.Instant;
import java.util.Objects;

/** Immutable listing published by a home-service provider. */
public record ServiceListing(
        String id,
        String providerUsername,
        String providerName,
        ListingCategory category,
        String title,
        String description,
        String area,
        String phone,
        int pkrMin,
        int pkrMax,
        ListingStatus status,
        Instant createdAt
) {
    public ServiceListing {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(providerUsername, "providerUsername");
        Objects.requireNonNull(category, "category");
        Objects.requireNonNull(status, "status");
        if (pkrMin < 0 || pkrMax < pkrMin) throw new IllegalArgumentException("Invalid PKR range");
    }

    public ServiceListing withStatus(ListingStatus next) {
        return new ServiceListing(id, providerUsername, providerName, category, title, description,
                area, phone, pkrMin, pkrMax, next, createdAt);
    }
}
