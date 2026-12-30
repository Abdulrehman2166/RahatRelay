package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.AccountStatus;
import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.Optional;

public class SqliteInvitationRepository {
    private final Database db;

    public SqliteInvitationRepository(Database db) {
        this.db = db;
    }

    public void save(Invitation invitation) {
        String sql = "INSERT INTO invites(id,token_hash,organization_id,district_id,role,created_by,created_at,expires_at) " +
                "VALUES(?,?,?,?,?,?,?,?)";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, invitation.id());
            ps.setString(2, invitation.tokenHash());
            ps.setString(3, invitation.organizationId());
            ps.setString(4, invitation.districtId());
            ps.setString(5, invitation.role().name());
            ps.setString(6, invitation.createdBy());
            ps.setString(7, Instant.now().toString());
            ps.setString(8, invitation.expiresAt().toString());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not save invitation", e);
        }
    }

    public boolean isPending(String tokenHash, Instant now) {
        String sql = "SELECT 1 FROM invites WHERE token_hash=? AND accepted_at IS NULL AND expires_at>?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, tokenHash);
            ps.setString(2, now.toString());
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not verify invitation", e);
        }
    }

    public Optional<User> accept(String tokenHash, String username, String phone, String salt,
                                 String passwordHash, Instant now) {
        // BEGIN IMMEDIATE acquires the RESERVED write lock before the first SELECT, avoiding
        // the SQLite deferred-transaction read->write lock upgrade deadlock (SQLITE_BUSY).
        try (Connection c = db.connect(); Statement tx = c.createStatement()) {
            tx.execute("BEGIN IMMEDIATE");
            try {
                Invitation invitation;
                String findSql = "SELECT * FROM invites WHERE token_hash=? AND accepted_at IS NULL AND expires_at>?";
                try (PreparedStatement ps = c.prepareStatement(findSql)) {
                    ps.setString(1, tokenHash);
                    ps.setString(2, now.toString());
                    try (ResultSet rs = ps.executeQuery()) {
                        if (!rs.next()) return Optional.empty();
                        invitation = new Invitation(
                                rs.getString("id"),
                                rs.getString("token_hash"),
                                rs.getString("organization_id"),
                                rs.getString("district_id"),
                                UserRole.valueOf(rs.getString("role")),
                                rs.getString("created_by"),
                                Instant.parse(rs.getString("expires_at")),
                                null
                        );
                    }
                }

                try (PreparedStatement ps = c.prepareStatement("SELECT 1 FROM users WHERE username=?")) {
                    ps.setString(1, username);
                    try (ResultSet rs = ps.executeQuery()) {
                        if (rs.next()) throw new IllegalArgumentException("That username is already in use.");
                    }
                }

                try (PreparedStatement ps = c.prepareStatement(
                        "UPDATE invites SET accepted_at=?,accepted_by=? WHERE id=? AND accepted_at IS NULL AND expires_at>?")) {
                    ps.setString(1, now.toString());
                    ps.setString(2, username);
                    ps.setString(3, invitation.id());
                    ps.setString(4, now.toString());
                    if (ps.executeUpdate() != 1) return Optional.empty();
                }

                try (PreparedStatement ps = c.prepareStatement(
                        "INSERT INTO users(username,role,salt_base64,hash_base64,status,organization_id,district_id," +
                                "failed_login_attempts,phone,display_name,created_at,verified_at) " +
                                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")) {
                    ps.setString(1, username);
                    ps.setString(2, invitation.role().name());
                    ps.setString(3, salt);
                    ps.setString(4, passwordHash);
                    ps.setString(5, AccountStatus.ACTIVE.name());
                    ps.setString(6, invitation.organizationId());
                    ps.setString(7, invitation.districtId());
                    ps.setInt(8, 0);
                    ps.setString(9, phone);
                    ps.setString(10, username);
                    ps.setString(11, now.toString());
                    ps.setString(12, now.toString());
                    ps.executeUpdate();
                }
                tx.execute("COMMIT");
                return Optional.of(new User(username, invitation.role(), salt, passwordHash, AccountStatus.ACTIVE,
                        invitation.organizationId(), invitation.districtId(), 0));
            } catch (RuntimeException | SQLException e) {
                try { tx.execute("ROLLBACK"); } catch (SQLException ignored) { /* closed below */ }
                throw e;
            }
        } catch (SQLException e) {
            throw new StorageException("Could not accept invitation", e);
        }
    }
}
