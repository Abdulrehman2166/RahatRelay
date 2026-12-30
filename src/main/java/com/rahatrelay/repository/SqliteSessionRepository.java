package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.UserRole;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;

public class SqliteSessionRepository {
    private final Database db;

    public SqliteSessionRepository(Database db) {
        this.db = db;
    }

    public void create(String rawToken, String username, Instant now, Duration lifetime) {
        String sql = "INSERT INTO sessions(token_hash,username,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, hashToken(rawToken));
            ps.setString(2, username);
            ps.setString(3, now.toString());
            ps.setString(4, now.plus(lifetime).toString());
            ps.setString(5, now.toString());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not create session", e);
        }
    }

    public Optional<SessionInfo> findActive(String rawToken, Instant now, Duration slidingLifetime) {
        String tokenHash = hashToken(rawToken);
        // BEGIN IMMEDIATE avoids a deferred-transaction SELECT->UPDATE lock upgrade deadlock.
        try (Connection c = db.connect(); Statement tx = c.createStatement()) {
            tx.execute("BEGIN IMMEDIATE");
            try {
                String sql = "SELECT s.username,s.created_at,u.role FROM sessions s " +
                        "JOIN users u ON u.username=s.username " +
                        "WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND u.status='ACTIVE'";
                SessionInfo info;
                try (PreparedStatement ps = c.prepareStatement(sql)) {
                    ps.setString(1, tokenHash);
                    ps.setString(2, now.toString());
                    try (ResultSet rs = ps.executeQuery()) {
                        if (!rs.next()) return Optional.empty();
                        info = new SessionInfo(
                                rawToken,
                                rs.getString("username"),
                                UserRole.valueOf(rs.getString("role")),
                                Instant.parse(rs.getString("created_at"))
                        );
                    }
                }
                try (PreparedStatement ps = c.prepareStatement(
                        "UPDATE sessions SET last_seen_at=?,expires_at=? WHERE token_hash=? AND revoked_at IS NULL")) {
                    ps.setString(1, now.toString());
                    ps.setString(2, now.plus(slidingLifetime).toString());
                    ps.setString(3, tokenHash);
                    if (ps.executeUpdate() != 1) return Optional.empty();
                }
                tx.execute("COMMIT");
                return Optional.of(info);
            } catch (RuntimeException | SQLException e) {
                try { tx.execute("ROLLBACK"); } catch (SQLException ignored) { /* closed below */ }
                throw e;
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read session", e);
        }
    }

    public void revoke(String rawToken, Instant now) {
        try (Connection c = db.connect();
             PreparedStatement ps = c.prepareStatement(
                     "UPDATE sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL")) {
            ps.setString(1, now.toString());
            ps.setString(2, hashToken(rawToken));
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not revoke session", e);
        }
    }

    private String hashToken(String rawToken) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(rawToken.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 is unavailable", e);
        }
    }

    public record SessionInfo(String token, String username, UserRole role, Instant createdAt) {
    }
}
