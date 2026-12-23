package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.Resource;
import com.rahatrelay.model.ResourceType;

import java.sql.*;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

public class SqliteResourceRepository {
    private final Database db;
    public SqliteResourceRepository(Database db) { this.db = db; }

    public void save(Resource r) {
        String sql = "INSERT INTO resources(id,name,type,area,available,assigned_request_id) VALUES(?,?,?,?,?,?) " +
                "ON CONFLICT(id) DO UPDATE SET name=excluded.name,type=excluded.type,area=excluded.area," +
                "available=excluded.available,assigned_request_id=excluded.assigned_request_id";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, r.id());
            ps.setString(2, r.name());
            ps.setString(3, r.type().name());
            ps.setString(4, r.area());
            ps.setInt(5, r.available() ? 1 : 0);
            ps.setString(6, r.assignedRequestId());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not save resource", e);
        }
    }

    public Optional<Resource> findById(String id) {
        String sql = "SELECT * FROM resources WHERE id=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) return Optional.of(map(rs));
                return Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read resource", e);
        }
    }

    public List<Resource> findAll() {
        String sql = "SELECT * FROM resources";
        List<Resource> out = new ArrayList<>();
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql); ResultSet rs = ps.executeQuery()) {
            while (rs.next()) out.add(map(rs));
            return out;
        } catch (SQLException e) {
            throw new StorageException("Could not list resources", e);
        }
    }

    /**
     * Atomic conditional update: reserve resource only if it is still available.
     * Returns true if exactly one row was updated (this caller won).
     */
    public boolean reserveIfAvailable(String resourceId, String requestId) {
        String sql = "UPDATE resources SET available=0, assigned_request_id=? WHERE id=? AND available=1";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, requestId);
            ps.setString(2, resourceId);
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not reserve resource", e);
        }
    }

    public boolean releaseIfAssigned(String resourceId, String requestId) {
        String sql = "UPDATE resources SET available=1, assigned_request_id=NULL WHERE id=? AND assigned_request_id=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, resourceId);
            ps.setString(2, requestId);
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not release resource reservation", e);
        }
    }

    private Resource map(ResultSet rs) throws SQLException {
        return new Resource(
                rs.getString("id"),
                rs.getString("name"),
                ResourceType.valueOf(rs.getString("type")),
                rs.getString("area"),
                rs.getInt("available") == 1,
                rs.getString("assigned_request_id")
        );
    }
}
