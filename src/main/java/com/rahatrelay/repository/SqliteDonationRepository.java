package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.Donation;

import java.sql.*;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

public class SqliteDonationRepository {
    private final Database db;
    public SqliteDonationRepository(Database db) { this.db = db; }

    public void save(Donation d) {
        String sql = "INSERT INTO donations(id,donor_name,category,total_boxes,remaining_boxes,prepared_at,expires_at) VALUES(?,?,?,?,?,?,?) " +
                "ON CONFLICT(id) DO UPDATE SET donor_name=excluded.donor_name,category=excluded.category," +
                "total_boxes=excluded.total_boxes,remaining_boxes=excluded.remaining_boxes," +
                "prepared_at=excluded.prepared_at,expires_at=excluded.expires_at";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, d.id());
            ps.setString(2, d.donorName());
            ps.setString(3, d.category());
            ps.setInt(4, d.totalBoxes());
            ps.setInt(5, d.remainingBoxes());
            ps.setString(6, d.preparedAt().toString());
            ps.setString(7, d.expiresAt().toString());
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new StorageException("Could not save donation", e);
        }
    }

    public Optional<Donation> findById(String id) {
        String sql = "SELECT * FROM donations WHERE id=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) return Optional.of(map(rs));
                return Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read donation", e);
        }
    }

    public List<Donation> findAll() {
        String sql = "SELECT * FROM donations";
        List<Donation> out = new ArrayList<>();
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql); ResultSet rs = ps.executeQuery()) {
            while (rs.next()) out.add(map(rs));
            return out;
        } catch (SQLException e) {
            throw new StorageException("Could not list donations", e);
        }
    }

    /**
     * Atomic conditional claim: deduct boxes only when enough remain and the batch is not expired.
     * Returns true if exactly one row was updated.
     */
    public boolean claimIfAvailable(String donationId, int boxes) {
        return claimIfAvailable(donationId, boxes, Instant.now());
    }

    public boolean claimIfAvailable(String donationId, int boxes, Instant now) {
        String sql = "UPDATE donations SET remaining_boxes = remaining_boxes - ? " +
                "WHERE id=? AND remaining_boxes >= ? AND expires_at > ?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setInt(1, boxes);
            ps.setString(2, donationId);
            ps.setInt(3, boxes);
            ps.setString(4, now.toString());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not claim donation", e);
        }
    }

    /**
     * Marks an expired batch as expired (remaining_boxes = 0) only if it is still unclaimed.
     * Returns true if exactly one row was updated, so concurrent claims are never overwritten.
     */
    public boolean expireIfUnclaimed(String donationId, Instant now) {
        String sql = "UPDATE donations SET remaining_boxes = 0 " +
                "WHERE id=? AND expires_at <= ? AND remaining_boxes > 0";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, donationId);
            ps.setString(2, now.toString());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not expire donation", e);
        }
    }

    private Donation map(ResultSet rs) throws SQLException {
        return new Donation(
                rs.getString("id"),
                rs.getString("donor_name"),
                rs.getString("category"),
                rs.getInt("total_boxes"),
                rs.getInt("remaining_boxes"),
                Instant.parse(rs.getString("prepared_at")),
                Instant.parse(rs.getString("expires_at"))
        );
    }
}
