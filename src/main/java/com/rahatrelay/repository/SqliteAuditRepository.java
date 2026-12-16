package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.AuditEvent;

import java.sql.*;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public class SqliteAuditRepository {
    private final Database db;
    public SqliteAuditRepository(Database db) { this.db = db; }

    public void append(AuditEvent event) {
        String sql = "INSERT INTO audit_events(id,at,actor,action,details) VALUES(?,?,?,?,?)";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, event.id().toString());
            ps.setString(2, event.at().toString());
            ps.setString(3, event.actor());
            ps.setString(4, event.action());
            ps.setString(5, event.details());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not append audit event", e);
        }
    }

    public List<AuditEvent> findAll() {
        String sql = "SELECT * FROM audit_events ORDER BY at DESC";
        List<AuditEvent> out = new ArrayList<>();
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql); ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                out.add(new AuditEvent(
                        UUID.fromString(rs.getString("id")),
                        Instant.parse(rs.getString("at")),
                        rs.getString("actor"),
                        rs.getString("action"),
                        rs.getString("details")
                ));
            }
            return out;
        } catch (SQLException e) {
            throw new StorageException("Could not list audit events", e);
        }
    }
}
