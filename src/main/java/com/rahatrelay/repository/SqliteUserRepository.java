package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;

import java.sql.*;
import java.util.Optional;

public class SqliteUserRepository {
    private final Database db;
    public SqliteUserRepository(Database db) { this.db = db; }

    public void save(User user) {
        String sql = "INSERT OR REPLACE INTO users(username,role,salt_base64,hash_base64) VALUES(?,?,?,?)";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, user.username());
            ps.setString(2, user.role().name());
            ps.setString(3, user.saltBase64());
            ps.setString(4, user.hashBase64());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not save user", e);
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
                            rs.getString("hash_base64")));
                }
                return Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read user", e);
        }
    }
}
