package com.rahatrelay.model;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** Immutable record of a resource assignment decision. */
public record Assignment(
        UUID id,
        UUID requestId,
        String resourceId,
        String coordinator,
        String reason,
        Instant createdAt
) {
    public Assignment {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(requestId, "requestId");
        Objects.requireNonNull(resourceId, "resourceId");
        Objects.requireNonNull(coordinator, "coordinator");
        Objects.requireNonNull(createdAt, "createdAt");
    }
}
