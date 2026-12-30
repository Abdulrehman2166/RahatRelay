package com.rahatrelay.model;

import java.util.Objects;

/** User account (password stored as salted hash) with the name used for personalized greetings. */
public record User(
        String username,
        UserRole role,
        String saltBase64,
        String hashBase64,
        AccountStatus status,
        String organizationId,
        String districtId,
        int failedLoginAttempts,
        String displayName
) {
    public User {
        Objects.requireNonNull(username, "username");
        Objects.requireNonNull(role, "role");
        Objects.requireNonNull(saltBase64, "saltBase64");
        Objects.requireNonNull(hashBase64, "hashBase64");
        Objects.requireNonNull(status, "status");
        Objects.requireNonNull(organizationId, "organizationId");
        Objects.requireNonNull(districtId, "districtId");
        if (failedLoginAttempts < 0) throw new IllegalArgumentException("failedLoginAttempts cannot be negative");
        displayName = displayName == null ? "" : displayName.trim();
    }

    public User(String username, UserRole role, String saltBase64, String hashBase64) {
        this(username, role, saltBase64, hashBase64, AccountStatus.ACTIVE, "demo-org", "demo-district", 0, "");
    }

    public User(String username, UserRole role, String saltBase64, String hashBase64,
                AccountStatus status, String organizationId, String districtId, int failedLoginAttempts) {
        this(username, role, saltBase64, hashBase64, status, organizationId, districtId, failedLoginAttempts, "");
    }
}
