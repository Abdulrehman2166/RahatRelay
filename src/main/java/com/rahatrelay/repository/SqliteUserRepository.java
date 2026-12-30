package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.model.AccountStatus;

import java.sql.*;
import java.util.Optional;

public class SqliteUserRepository {
    private final Database db;
    public SqliteUserRepository(Database db) { this.db = db; }

    public void save(User user) {
        String sql = "INSERT INTO users(username,role,salt_base64,hash_base64,status,organization_id,district_id," +
                "failed_login_attempts,created_at,display_name) " +
                "VALUES(?,?,?,?,?,?,?,?,?,?) " +
                "ON CONFLICT(username) DO UPDATE SET role=excluded.role,salt_base64=excluded.salt_base64," +
                "hash_base64=excluded.hash_base64,status=excluded.status,organization_id=excluded.organization_id," +
                "district_id=excluded.district_id,failed_login_attempts=excluded.failed_login_attempts," +
                "display_name=CASE WHEN excluded.display_name<>'' THEN excluded.display_name ELSE users.display_name END";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, user.username());
            ps.setString(2, user.role().name());
            ps.setString(3, user.saltBase64());
            ps.setString(4, user.hashBase64());
            ps.setString(5, user.status().name());
            ps.setString(6, user.organizationId());
            ps.setString(7, user.districtId());
            ps.setInt(8, user.failedLoginAttempts());
            ps.setString(9, java.time.Instant.now().toString());
            ps.setString(10, user.displayName());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not save user", e);
        }
    }

    public boolean createIfAbsent(User user, String phone) {
        String sql = "INSERT INTO users(username,role,salt_base64,hash_base64,status,organization_id,district_id," +
                "failed_login_attempts,phone,display_name,created_at) " +
                "SELECT ?,?,?,?,?,?,?,?,?,?,? " +
                "WHERE NOT EXISTS (SELECT 1 FROM users WHERE LOWER(username)=LOWER(?))";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, user.username());
            ps.setString(2, user.role().name());
            ps.setString(3, user.saltBase64());
            ps.setString(4, user.hashBase64());
            ps.setString(5, user.status().name());
            ps.setString(6, user.organizationId());
            ps.setString(7, user.districtId());
            ps.setInt(8, user.failedLoginAttempts());
            ps.setString(9, phone == null ? "" : phone);
            ps.setString(10, user.displayName());
            ps.setString(11, java.time.Instant.now().toString());
            ps.setString(12, user.username());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            if (e.getMessage() != null && e.getMessage().toLowerCase(java.util.Locale.ROOT).contains("unique")) {
                return false;
            }
            throw new StorageException("Could not create user", e);
        }
    }

    public boolean existsByUsernameIgnoreCase(String username) {
        String sql = "SELECT 1 FROM users WHERE LOWER(username)=LOWER(?) LIMIT 1";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, username);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not check username availability", e);
        }
    }

    public boolean updateDisplayName(String username, String displayName) {
        String sql = "UPDATE users SET display_name=? WHERE username=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, displayName);
            ps.setString(2, username);
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not update display name", e);
        }
    }

    public void recordFailedLogin(String username, int lockThreshold) {
        String sql = "UPDATE users SET failed_login_attempts=failed_login_attempts+1," +
                "status=CASE WHEN failed_login_attempts+1>=? THEN 'LOCKED' ELSE status END " +
                "WHERE username=? AND status='ACTIVE'";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setInt(1, lockThreshold);
            ps.setString(2, username);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not record failed login", e);
        }
    }

    public void clearFailedLogins(String username) {
        String sql = "UPDATE users SET failed_login_attempts=0 WHERE username=? AND status='ACTIVE'";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, username);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not reset failed login count", e);
        }
    }

    public boolean updateStatus(String username, AccountStatus expected, AccountStatus target) {
        String sql = "UPDATE users SET status=?,failed_login_attempts=CASE WHEN ?='ACTIVE' THEN 0 " +
                "ELSE failed_login_attempts END WHERE username=? AND status=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, target.name());
            ps.setString(2, target.name());
            ps.setString(3, username);
            ps.setString(4, expected.name());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not update account status", e);
        }
    }

    public int countActiveAdministrators() {
        String sql = "SELECT COUNT(*) FROM users WHERE status='ACTIVE' " +
                "AND role IN ('ADMIN','AGENCY_ADMIN','SUPER_ADMIN')";
        try (Connection c = db.connect();
             PreparedStatement ps = c.prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            return rs.next() ? rs.getInt(1) : 0;
        } catch (SQLException e) {
            throw new StorageException("Could not count active administrators", e);
        }
    }

    public Optional<User> findByUsername(String username) {
        String sql = "SELECT * FROM users WHERE username=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, username);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return Optional.of(new User(
                            rs.getString("username"),
                            UserRole.valueOf(rs.getString("role")),
                            rs.getString("salt_base64"),
                            rs.getString("hash_base64"),
                            AccountStatus.valueOf(rs.getString("status")),
                            rs.getString("organization_id"),
                            rs.getString("district_id"),
                            rs.getInt("failed_login_attempts"),
                            rs.getString("display_name")));
                }
                return Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read user", e);
        }
    }
}
