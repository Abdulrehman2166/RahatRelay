package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.AuditEvent;
import com.rahatrelay.model.AuditVerification;

import java.sql.*;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public class SqliteAuditRepository {
    private final Database db;
    public SqliteAuditRepository(Database db) { this.db = db; }

    public synchronized void append(AuditEvent event) {
        String sql = "INSERT INTO audit_events(id,at,actor,action,details,prev_hash,record_hash) VALUES(?,?,?,?,?,?,?)";
        try (Connection c = db.connect(); Statement transaction = c.createStatement()) {
            transaction.execute("BEGIN IMMEDIATE");
            String previousHash = latestHash(c);
            String id = event.id().toString();
            String at = event.at().toString();
            String actor = event.actor();
            String action = event.action();
            String details = event.details();
            String recordHash = AuditHashChain.hash(previousHash, id, at, actor, action, details);
            try (PreparedStatement ps = c.prepareStatement(sql)) {
                ps.setString(1, id);
                ps.setString(2, at);
                ps.setString(3, actor);
                ps.setString(4, action);
                ps.setString(5, details);
                ps.setString(6, previousHash);
                ps.setString(7, recordHash);
                ps.executeUpdate();
            }
            transaction.execute("COMMIT");
        } catch (SQLException e) {
            throw new StorageException("Could not append audit event", e);
        }
    }

    public List<AuditEvent> findAll() {
        String sql = "SELECT * FROM audit_events ORDER BY rowid DESC";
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

    public AuditVerification verifyIntegrity() {
        String sql = "SELECT id,at,actor,action,details,prev_hash,record_hash FROM audit_events ORDER BY rowid ASC";
        String previousHash = AuditHashChain.GENESIS_HASH;
        long totalRecords = 0;
        try (Connection c = db.connect();
             PreparedStatement ps = c.prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                totalRecords++;
                String id = rs.getString("id");
                String storedPrevious = rs.getString("prev_hash");
                String storedHash = rs.getString("record_hash");
                String expectedHash = AuditHashChain.hash(previousHash, id, rs.getString("at"),
                        rs.getString("actor"), rs.getString("action"), rs.getString("details"));
                if (!previousHash.equals(storedPrevious) || !expectedHash.equals(storedHash)) {
                    return new AuditVerification(false, totalRecords, id,
                            "Audit chain verification failed at record " + id + ".");
                }
                previousHash = storedHash;
            }
            return new AuditVerification(true, totalRecords, null,
                    "Verified all " + totalRecords + " audit records.");
        } catch (SQLException e) {
            throw new StorageException("Could not verify audit chain", e);
        }
    }

    private String latestHash(Connection c) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(
                "SELECT record_hash FROM audit_events ORDER BY rowid DESC LIMIT 1");
             ResultSet rs = ps.executeQuery()) {
            if (!rs.next()) return AuditHashChain.GENESIS_HASH;
            String hash = rs.getString(1);
            if (hash == null || hash.isBlank()) {
                throw new SQLException("Latest audit event has no record hash");
            }
            return hash;
        }
    }
}
