package com.rahatrelay.repository;

import com.rahatrelay.model.UserRole;

import java.time.Instant;

public record Invitation(
        String id,
        String tokenHash,
        String organizationId,
        String districtId,
        UserRole role,
        String createdBy,
        Instant expiresAt,
        Instant acceptedAt
) {
}
