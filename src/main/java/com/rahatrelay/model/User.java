package com.rahatrelay.model;

import java.util.Objects;

/** User account (password stored as salted hash). */
public record User(
        String username,
        UserRole role,
        String saltBase64,
        String hashBase64
) {
    public User {
        Objects.requireNonNull(username, "username");
        Objects.requireNonNull(role, "role");
        Objects.requireNonNull(saltBase64, "saltBase64");
        Objects.requireNonNull(hashBase64, "hashBase64");
    }
}
