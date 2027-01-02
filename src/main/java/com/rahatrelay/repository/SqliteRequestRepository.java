package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.*;

import java.sql.*;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public class SqliteRequestRepository {
    private final Database db;

    public SqliteRequestRepository(Database db) { this.db = db; }

    private static final String INSERT_SQL =
            "INSERT INTO requests(id,location,area,household_size,need,medical,children,elderly,notes,status,created_at,assigned_resource_id,priority_score,score_breakdown,source,email) " +
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ";

    public void save(RescueRequest r) {
        String sql = INSERT_SQL +
                "ON CONFLICT(id) DO UPDATE SET location=excluded.location,area=excluded.area," +
                "household_size=excluded.household_size,need=excluded.need,medical=excluded.medical," +
                "children=excluded.children,elderly=excluded.elderly,notes=excluded.notes," +
                "status=excluded.status,created_at=excluded.created_at," +
                "assigned_resource_id=excluded.assigned_resource_id,priority_score=excluded.priority_score," +
                "score_breakdown=excluded.score_breakdown,source=excluded.source,email=excluded.email";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            bind(ps, r);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not save request", e);
        }
    }

    /**
     * Atomic duplicate-safe insert. Returns false (without overwriting) if the id already exists.
     * Use this for client-supplied UUIDs instead of exists()+save(), which is a TOCTOU race.
     */
    public boolean insertIfAbsent(RescueRequest r) {
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(
                INSERT_SQL + "ON CONFLICT(id) DO NOTHING")) {
            bind(ps, r);
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not insert request", e);
        }
    }

    /**
     * Compare-and-swap status transition. Only updates when the current status matches
     * {@code expected}, so an expiry sweep cannot overwrite a concurrent assignment.
     */
    public boolean casStatus(String id, RequestStatus expected, RequestStatus next, String assignedResourceId) {
        String sql = "UPDATE requests SET status=?,assigned_resource_id=? WHERE id=? AND status=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, next.name());
            ps.setString(2, assignedResourceId);
            ps.setString(3, id);
            ps.setString(4, expected.name());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not transition request status", e);
        }
    }

    private static void bind(PreparedStatement ps, RescueRequest r) throws SQLException {
        ps.setString(1, r.id().toString());
        ps.setString(2, r.location());
        ps.setString(3, r.area());
        ps.setInt(4, r.householdSize());
        ps.setString(5, r.need().name());
        ps.setInt(6, r.medical() ? 1 : 0);
        ps.setInt(7, r.children() ? 1 : 0);
        ps.setInt(8, r.elderly() ? 1 : 0);
        ps.setString(9, r.notes());
        ps.setString(10, r.status().name());
        ps.setString(11, r.createdAt().toString());
        ps.setString(12, r.assignedResourceId());
        ps.setInt(13, r.storedPriorityScore());
        ps.setString(14, String.join("\n", r.scoreBreakdown()));
        ps.setString(15, r.source());
        ps.setString(16, r.email());
    }

    public Optional<RescueRequest> findById(String id) {
        String sql = "SELECT * FROM requests WHERE id=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) return Optional.of(map(rs));
                return Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read request", e);
        }
    }

    public List<RescueRequest> findAll() {
        String sql = "SELECT * FROM requests";
        List<RescueRequest> out = new ArrayList<>();
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql); ResultSet rs = ps.executeQuery()) {
            while (rs.next()) out.add(map(rs));
            return out;
        } catch (SQLException e) {
            throw new StorageException("Could not list requests", e);
        }
    }

    public boolean exists(String id) {
        return findById(id).isPresent();
    }

    public void updateTriage(String id, int score, List<String> breakdown) {
        String sql = "UPDATE requests SET priority_score=?,score_breakdown=? WHERE id=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setInt(1, score);
            ps.setString(2, String.join("\n", breakdown));
            ps.setString(3, id);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not update request triage", e);
        }
    }

    /** A single row's refreshed triage score, used by {@link #updateTriageBatch}. */
    public record TriageUpdate(String id, int score, List<String> breakdown) {}

    /**
     * Persists many refreshed triage scores in one connection and one transaction. The queue read
     * path calls this instead of {@link #updateTriage} per row, so a backlog of N pending tickets
     * costs a single connection instead of N.
     */
    public void updateTriageBatch(List<TriageUpdate> updates) {
        if (updates == null || updates.isEmpty()) return;
        String sql = "UPDATE requests SET priority_score=?,score_breakdown=? WHERE id=?";
        try (Connection c = db.connect()) {
            boolean previousAutoCommit = c.getAutoCommit();
            c.setAutoCommit(false);
            try (PreparedStatement ps = c.prepareStatement(sql)) {
                for (TriageUpdate u : updates) {
                    ps.setInt(1, u.score());
                    ps.setString(2, String.join("\n", u.breakdown()));
                    ps.setString(3, u.id());
                    ps.addBatch();
                }
                ps.executeBatch();
                c.commit();
            } catch (SQLException e) {
                c.rollback();
                throw e;
            } finally {
                c.setAutoCommit(previousAutoCommit);
            }
        } catch (SQLException e) {
            throw new StorageException("Could not batch-update request triage", e);
        }
    }

    private RescueRequest map(ResultSet rs) throws SQLException {
        return new RescueRequest(
                UUID.fromString(rs.getString("id")),
                rs.getString("location"),
                rs.getString("area"),
                rs.getInt("household_size"),
                NeedType.valueOf(rs.getString("need")),
                rs.getInt("medical") == 1,
                rs.getInt("children") == 1,
                rs.getInt("elderly") == 1,
                rs.getString("notes"),
                RequestStatus.valueOf(rs.getString("status")),
                Instant.parse(rs.getString("created_at")),
                rs.getString("assigned_resource_id"),
                rs.getInt("priority_score"),
                decodeBreakdown(rs.getString("score_breakdown")),
                rs.getString("source"),
                rs.getString("email")
        );
    }

    private List<String> decodeBreakdown(String encoded) {
        if (encoded == null || encoded.isEmpty()) return List.of();
        return List.of(encoded.split("\\n", -1));
    }
}
