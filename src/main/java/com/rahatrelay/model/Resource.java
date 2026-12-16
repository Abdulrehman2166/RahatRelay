package com.rahatrelay.model;

import java.util.Objects;

/** A rescue/relief resource such as a boat or team. */
public record Resource(
        String id,
        String name,
        ResourceType type,
        String area,
        boolean available,
        String assignedRequestId
) {
    public Resource {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(name, "name");
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(area, "area");
        if (id.isBlank()) throw new IllegalArgumentException("id required");
    }

    public Resource assignTo(String requestId) {
        return new Resource(id, name, type, area, false, requestId);
    }

    public Resource release() {
        return new Resource(id, name, type, area, true, null);
    }
}
