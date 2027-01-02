package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.*;

import java.sql.*;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** SQLite store for home-service bookings. Booking insertion enforces one active job per listing atomically. */
public class SqliteHomeRequestRepository {
    private final Database db;

    public SqliteHomeRequestRepository(Database db) { this.db = db; }

    /** Inserts only when no active (REQUESTED/ACCEPTED) booking exists for this listing. */
    public boolean insertIfNoActiveBooking(HomeServiceRequest r) {
        String sql = "INSERT INTO home_service_requests(id,listing_id,category,issue,customer_username," +
                "customer_name,customer_phone,address,preferred_time,estimated_pkr_min,estimated_pkr_max," +
                "status,provider_username,created_at,accepted_at,completed_at,customer_email,organization_id,district_id) " +
                "SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'demo-org','demo-district' " +
                "WHERE NOT EXISTS (SELECT 1 FROM home_service_requests " +
                "  WHERE listing_id=? AND status IN ('REQUESTED','ACCEPTED'))";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            bind(ps, r);
            ps.setString(18, r.listingId());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not create home service booking", e);
        }
    }

    public boolean insertIfAbsent(HomeServiceRequest r) {
        String sql = "INSERT OR IGNORE INTO home_service_requests(id,listing_id,category,issue,customer_username," +
                "customer_name,customer_phone,address,preferred_time,estimated_pkr_min,estimated_pkr_max," +
                "status,provider_username,created_at,accepted_at,completed_at,customer_email,organization_id,district_id) " +
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'demo-org','demo-district')";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            bind(ps, r);
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not save home service booking", e);
        }
    }

    /** Conditional status transition: only succeeds when the row is still in the expected state. */
    public boolean casStatus(UUID id, BookingStatus expected, BookingStatus target, Instant at) {
        String sql = "UPDATE home_service_requests SET status=?," +
                "accepted_at=CASE WHEN ?='ACCEPTED' THEN ? ELSE accepted_at END," +
                "completed_at=CASE WHEN ?='COMPLETED' THEN ? ELSE completed_at END " +
                "WHERE id=? AND status=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, target.name());
            ps.setString(2, target.name());
            ps.setString(3, at.toString());
            ps.setString(4, target.name());
            ps.setString(5, at.toString());
            ps.setString(6, id.toString());
            ps.setString(7, expected.name());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not update booking status", e);
        }
    }

    public Optional<HomeServiceRequest> findById(UUID id) {
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(
                "SELECT * FROM home_service_requests WHERE id=?")) {
            ps.setString(1, id.toString());
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(map(rs)) : Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read home service booking", e);
        }
    }

    public List<HomeServiceRequest> findAll() {
        return query("SELECT * FROM home_service_requests ORDER BY created_at DESC");
    }

    public List<HomeServiceRequest> findByCustomer(String username) {
        return query("SELECT * FROM home_service_requests WHERE customer_username=? ORDER BY created_at DESC",
                List.of(username));
    }

    /** Private guest lookup: a customer's own bookings, matched by the email they booked with. */
    public List<HomeServiceRequest> findByCustomerEmail(String email) {
        return query("SELECT * FROM home_service_requests WHERE customer_email<>'' AND LOWER(customer_email)=LOWER(?) " +
                "ORDER BY created_at DESC", List.of(email));
    }

    public List<HomeServiceRequest> findByProvider(String username) {
        return query("SELECT * FROM home_service_requests WHERE provider_username=? ORDER BY created_at DESC",
                List.of(username));
    }

    private List<HomeServiceRequest> query(String sql, List<String> params) {
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < params.size(); i++) ps.setString(i + 1, params.get(i));
            List<HomeServiceRequest> out = new ArrayList<>();
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) out.add(map(rs));
            }
            return out;
        } catch (SQLException e) {
            throw new StorageException("Could not list home service bookings", e);
        }
    }

    private List<HomeServiceRequest> query(String sql) {
        return query(sql, List.of());
    }

    private void bind(PreparedStatement ps, HomeServiceRequest r) throws SQLException {
        ps.setString(1, r.id().toString());
        ps.setString(2, r.listingId());
        ps.setString(3, r.category().name());
        ps.setString(4, r.issue());
        ps.setString(5, r.customerUsername());
        ps.setString(6, r.customerName());
        ps.setString(7, r.customerPhone());
        ps.setString(8, r.address());
        ps.setString(9, r.preferredTime());
        ps.setInt(10, r.estimatedPkrMin());
        ps.setInt(11, r.estimatedPkrMax());
        ps.setString(12, r.status().name());
        ps.setString(13, r.providerUsername());
        ps.setString(14, r.createdAt().toString());
        ps.setString(15, r.acceptedAt() == null ? null : r.acceptedAt().toString());
        ps.setString(16, r.completedAt() == null ? null : r.completedAt().toString());
        ps.setString(17, r.customerEmail() == null ? "" : r.customerEmail());
    }

    private HomeServiceRequest map(ResultSet rs) throws SQLException {
        String accepted = rs.getString("accepted_at");
        String completed = rs.getString("completed_at");
        return new HomeServiceRequest(
                UUID.fromString(rs.getString("id")),
                rs.getString("listing_id"),
                ListingCategory.from(rs.getString("category")),
                rs.getString("issue"),
                rs.getString("customer_username"),
                rs.getString("customer_name"),
                rs.getString("customer_phone"),
                rs.getString("customer_email") == null ? "" : rs.getString("customer_email"),
                rs.getString("address"),
                rs.getString("preferred_time"),
                rs.getInt("estimated_pkr_min"),
                rs.getInt("estimated_pkr_max"),
                BookingStatus.valueOf(rs.getString("status")),
                rs.getString("provider_username"),
                Instant.parse(rs.getString("created_at")),
                accepted == null ? null : Instant.parse(accepted),
                completed == null ? null : Instant.parse(completed));
    }
}
