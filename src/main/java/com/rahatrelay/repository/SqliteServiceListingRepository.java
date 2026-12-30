package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;
import com.rahatrelay.model.ListingCategory;
import com.rahatrelay.model.ListingStatus;
import com.rahatrelay.model.ServiceListing;

import java.sql.*;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/** SQLite store for provider listings with conditional status updates (CAS). */
public class SqliteServiceListingRepository {
    private final Database db;

    public SqliteServiceListingRepository(Database db) { this.db = db; }

    public boolean insertIfAbsent(ServiceListing listing) {
        String sql = "INSERT OR IGNORE INTO service_listings(id,provider_username,provider_name,category,title," +
                "description,area,phone,pkr_min,pkr_max,status,created_at,organization_id,district_id) " +
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'demo-org','demo-district')";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            bind(ps, listing);
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not create listing", e);
        }
    }

    public boolean casStatus(String id, ListingStatus expected, ListingStatus target) {
        String sql = "UPDATE service_listings SET status=? WHERE id=? AND status=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, target.name());
            ps.setString(2, id);
            ps.setString(3, expected.name());
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new StorageException("Could not update listing status", e);
        }
    }

    public Optional<ServiceListing> findById(String id) {
        String sql = "SELECT * FROM service_listings WHERE id=?";
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            ps.setString(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? Optional.of(map(rs)) : Optional.empty();
            }
        } catch (SQLException e) {
            throw new StorageException("Could not read listing", e);
        }
    }

    public List<ServiceListing> findAll() {
        return query("SELECT * FROM service_listings ORDER BY created_at DESC, id ASC");
    }

    public List<ServiceListing> findApproved(String category, String area) {
        StringBuilder sql = new StringBuilder("SELECT * FROM service_listings WHERE status='APPROVED'");
        List<String> params = new ArrayList<>();
        if (category != null && !category.isBlank() && !"ALL".equalsIgnoreCase(category)) {
            sql.append(" AND category=?");
            params.add(ListingCategory.from(category).name());
        }
        if (area != null && !area.isBlank()) {
            sql.append(" AND LOWER(area) LIKE ?");
            params.add("%" + area.toLowerCase(java.util.Locale.ROOT) + "%");
        }
        sql.append(" ORDER BY pkr_min ASC, id ASC");
        return query(sql.toString(), params);
    }

    public List<ServiceListing> findByProvider(String providerUsername) {
        return query("SELECT * FROM service_listings WHERE provider_username=? ORDER BY created_at DESC",
                List.of(providerUsername));
    }

    private List<ServiceListing> query(String sql, List<String> params) {
        try (Connection c = db.connect(); PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < params.size(); i++) ps.setString(i + 1, params.get(i));
            List<ServiceListing> out = new ArrayList<>();
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) out.add(map(rs));
            }
            return out;
        } catch (SQLException e) {
            throw new StorageException("Could not list listings", e);
        }
    }

    private List<ServiceListing> query(String sql) {
        return query(sql, List.of());
    }

    private void bind(PreparedStatement ps, ServiceListing l) throws SQLException {
        ps.setString(1, l.id());
        ps.setString(2, l.providerUsername());
        ps.setString(3, l.providerName());
        ps.setString(4, l.category().name());
        ps.setString(5, l.title());
        ps.setString(6, l.description());
        ps.setString(7, l.area());
        ps.setString(8, l.phone());
        ps.setInt(9, l.pkrMin());
        ps.setInt(10, l.pkrMax());
        ps.setString(11, l.status().name());
        ps.setString(12, l.createdAt().toString());
    }

    private ServiceListing map(ResultSet rs) throws SQLException {
        return new ServiceListing(
                rs.getString("id"),
                rs.getString("provider_username"),
                rs.getString("provider_name"),
                ListingCategory.from(rs.getString("category")),
                rs.getString("title"),
                rs.getString("description"),
                rs.getString("area"),
                rs.getString("phone"),
                rs.getInt("pkr_min"),
                rs.getInt("pkr_max"),
                ListingStatus.valueOf(rs.getString("status")),
                Instant.parse(rs.getString("created_at")));
    }
}
