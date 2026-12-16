package com.rahatrelay.model;

import java.util.Objects;
import java.time.Instant;

/** Food/relief donation batch. */
public record Donation(
        String id,
        String donorName,
        String category,
        int totalBoxes,
        int remainingBoxes,
        Instant preparedAt,
        Instant expiresAt
) {
    public Donation {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(donorName, "donorName");
        Objects.requireNonNull(category, "category");
        Objects.requireNonNull(preparedAt, "preparedAt");
        Objects.requireNonNull(expiresAt, "expiresAt");
        if (totalBoxes < 0 || remainingBoxes < 0) throw new IllegalArgumentException("boxes must be >= 0");
        if (remainingBoxes > totalBoxes) throw new IllegalArgumentException("remaining > total");
    }

    public boolean isExpired(Instant now) {
        return now.isAfter(expiresAt);
    }

    public Donation claim(int boxes) {
        if (boxes <= 0) throw new IllegalArgumentException("boxes must be > 0");
        if (boxes > remainingBoxes) throw new IllegalArgumentException("not enough boxes");
        return new Donation(id, donorName, category, totalBoxes, remainingBoxes - boxes, preparedAt, expiresAt);
    }
}
