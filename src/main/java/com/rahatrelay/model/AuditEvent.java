package com.rahatrelay.model;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** Immutable audit log entry. */
public record AuditEvent(
        UUID id,
        Instant at,
        String actor,
        String action,
        String details
) {
    public AuditEvent {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(at, "at");
        Objects.requireNonNull(actor, "actor");
        Objects.requireNonNull(action, "action");
        Objects.requireNonNull(details, "details");
    }
}
