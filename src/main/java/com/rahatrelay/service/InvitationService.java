package com.rahatrelay.service;

import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.Invitation;
import com.rahatrelay.repository.SqliteInvitationRepository;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Set;
import java.util.UUID;

public class InvitationService {
    private static final Set<UserRole> INVITABLE_ROLES = Set.of(UserRole.COORDINATOR, UserRole.SHELTER_MANAGER);
    private final SqliteInvitationRepository invitations;
    private final PasswordHasher hasher;
    private final SecureRandom random = new SecureRandom();

    public InvitationService(SqliteInvitationRepository invitations, PasswordHasher hasher) {
        this.invitations = invitations;
        this.hasher = hasher;
    }

    public IssuedInvitation create(String organizationId, String districtId, UserRole role,
                                   String createdBy, Duration lifetime) {
        if (!INVITABLE_ROLES.contains(role)) {
            throw new IllegalArgumentException("Only coordinator and shelter-manager invitations are allowed.");
        }
        if (lifetime.compareTo(Duration.ofMinutes(10)) < 0 || lifetime.compareTo(Duration.ofDays(7)) > 0) {
            throw new IllegalArgumentException("Invitation expiry must be between 10 minutes and 7 days.");
        }
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant expiresAt = Instant.now().plus(lifetime);
        Invitation invitation = new Invitation(UUID.randomUUID().toString(), hashToken(token),
                organizationId, districtId, role, createdBy, expiresAt, null);
        invitations.save(invitation);
        return new IssuedInvitation(token, expiresAt, role);
    }

    public void validateAcceptance(String token, String username, String phone, String password) {
        if (token == null || token.isBlank()) throw new IllegalArgumentException("Invitation token is required.");
        if (username == null || !username.matches("[A-Za-z0-9._-]{3,32}")) {
            throw new IllegalArgumentException("Username must be 3-32 letters, digits, dots, underscores or hyphens.");
        }
        if (password == null || password.length() < 12) {
            throw new IllegalArgumentException("Password must contain at least 12 characters.");
        }
        if (phone == null || phone.isBlank()) throw new IllegalArgumentException("Verified phone number is required.");
    }

    public User accept(String token, String username, String phone, String password, Instant now) {
        validateAcceptance(token, username, phone, password);
        String salt = hasher.newSaltBase64();
        String passwordHash = hasher.hashBase64(password, salt);
        return invitations.accept(hashToken(token), username, phone, salt, passwordHash, now)
                .orElseThrow(() -> new IllegalArgumentException("Invitation is invalid, expired or already used."));
    }

    public boolean isPending(String token, Instant now) {
        return token != null && !token.isBlank() && invitations.isPending(hashToken(token), now);
    }

    private String hashToken(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 is unavailable", e);
        }
    }

    public record IssuedInvitation(String token, Instant expiresAt, UserRole role) {
    }
}
