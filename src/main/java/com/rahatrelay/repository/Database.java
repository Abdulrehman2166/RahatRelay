package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;

/** Opens SQLite connection and creates tables. */
public class Database {
    private final String url;

    public Database(String filePath) {
        this.url = "jdbc:sqlite:" + filePath;
    }

    public Connection connect() {
        try {
            Connection c = DriverManager.getConnection(url);
            try (Statement st = c.createStatement()) {
                // WAL lets readers run while a single writer works (persisted in the file);
                // the remaining pragmas are cheap per-connection tuning for throughput.
                st.execute("PRAGMA journal_mode = WAL");
                st.execute("PRAGMA synchronous = NORMAL");
                st.execute("PRAGMA foreign_keys = ON");
                st.execute("PRAGMA busy_timeout = 5000");
                st.execute("PRAGMA temp_store = MEMORY");
                st.execute("PRAGMA cache_size = -16000");
                st.execute("PRAGMA mmap_size = 134217728");
            }
            return c;
        } catch (SQLException e) {
            throw new StorageException("Could not open database", e);
        }
    }

    public void init() {
        try (Connection c = connect()) {
            c.setAutoCommit(false);
            try (Statement st = c.createStatement()) {
                st.executeUpdate("CREATE TABLE IF NOT EXISTS schema_migrations (" +
                        "version INTEGER PRIMARY KEY," +
                        "applied_at TEXT NOT NULL)");
            }
            applyMigration(c, 1, this::createLegacySchema);
            applyMigration(c, 2, this::migrateIdentityAndTenancy);
            applyMigration(c, 3, this::migrateAuditHashChain);
            applyMigration(c, 4, this::migrateRequestTriage);
            applyMigration(c, 5, this::migrateHomeServices);
            applyMigration(c, 6, this::addPerformanceIndexes);
            applyMigration(c, 7, this::migrateRequestPrivacy);
            c.commit();
        } catch (SQLException e) {
            throw new StorageException("Could not initialize database", e);
        }
    }

    private void createLegacySchema(Connection c) throws SQLException {
        try (Statement st = c.createStatement()) {
            st.executeUpdate("CREATE TABLE IF NOT EXISTS requests (" +
                    "id TEXT PRIMARY KEY," +
                    "location TEXT NOT NULL," +
                    "area TEXT NOT NULL," +
                    "household_size INTEGER NOT NULL," +
                    "need TEXT NOT NULL," +
                    "medical INTEGER NOT NULL," +
                    "children INTEGER NOT NULL," +
                    "elderly INTEGER NOT NULL," +
                    "notes TEXT," +
                    "status TEXT NOT NULL," +
                    "created_at TEXT NOT NULL," +
                    "assigned_resource_id TEXT)");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS resources (" +
                    "id TEXT PRIMARY KEY," +
                    "name TEXT NOT NULL," +
                    "type TEXT NOT NULL," +
                    "area TEXT NOT NULL," +
                    "available INTEGER NOT NULL," +
                    "assigned_request_id TEXT)");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS donations (" +
                    "id TEXT PRIMARY KEY," +
                    "donor_name TEXT NOT NULL," +
                    "category TEXT NOT NULL," +
                    "total_boxes INTEGER NOT NULL," +
                    "remaining_boxes INTEGER NOT NULL," +
                    "prepared_at TEXT NOT NULL," +
                    "expires_at TEXT NOT NULL)");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS audit_events (" +
                    "id TEXT PRIMARY KEY," +
                    "at TEXT NOT NULL," +
                    "actor TEXT NOT NULL," +
                    "action TEXT NOT NULL," +
                    "details TEXT NOT NULL)");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS users (" +
                    "username TEXT PRIMARY KEY," +
                    "role TEXT NOT NULL," +
                    "salt_base64 TEXT NOT NULL," +
                    "hash_base64 TEXT NOT NULL)");
        }
    }

    private void migrateIdentityAndTenancy(Connection c) throws SQLException {
        try (Statement st = c.createStatement()) {
            st.executeUpdate("CREATE TABLE IF NOT EXISTS organizations (" +
                    "id TEXT PRIMARY KEY," +
                    "name TEXT NOT NULL," +
                    "created_at TEXT NOT NULL)");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS districts (" +
                    "id TEXT PRIMARY KEY," +
                    "organization_id TEXT NOT NULL REFERENCES organizations(id)," +
                    "name TEXT NOT NULL)");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS sessions (" +
                    "token_hash TEXT PRIMARY KEY," +
                    "username TEXT NOT NULL REFERENCES users(username)," +
                    "created_at TEXT NOT NULL," +
                    "expires_at TEXT NOT NULL," +
                    "last_seen_at TEXT NOT NULL," +
                    "device_label TEXT NOT NULL DEFAULT ''," +
                    "revoked_at TEXT)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS sessions_username_idx ON sessions(username)");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS otp_challenges (" +
                    "id TEXT PRIMARY KEY," +
                    "phone TEXT NOT NULL," +
                    "code_hash TEXT NOT NULL," +
                    "purpose TEXT NOT NULL," +
                    "created_at TEXT NOT NULL," +
                    "expires_at TEXT NOT NULL," +
                    "resend_after TEXT NOT NULL," +
                    "attempts INTEGER NOT NULL DEFAULT 0," +
                    "consumed_at TEXT)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS otp_phone_purpose_idx ON otp_challenges(phone, purpose)");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS invites (" +
                    "id TEXT PRIMARY KEY," +
                    "token_hash TEXT NOT NULL UNIQUE," +
                    "organization_id TEXT NOT NULL REFERENCES organizations(id)," +
                    "district_id TEXT NOT NULL REFERENCES districts(id)," +
                    "role TEXT NOT NULL," +
                    "created_by TEXT NOT NULL REFERENCES users(username)," +
                    "created_at TEXT NOT NULL," +
                    "expires_at TEXT NOT NULL," +
                    "accepted_at TEXT," +
                    "accepted_by TEXT)");
        }

        insertIfMissing(c, "INSERT OR IGNORE INTO organizations(id,name,created_at) VALUES(?,?,?)",
                "demo-org", "RahatRelay", java.time.Instant.now().toString());
        insertIfMissing(c, "INSERT OR IGNORE INTO districts(id,organization_id,name) VALUES(?,?,?)",
                "demo-district", "demo-org", "Central District");

        ensureColumn(c, "users", "status", "TEXT NOT NULL DEFAULT 'ACTIVE'");
        ensureColumn(c, "users", "organization_id", "TEXT NOT NULL DEFAULT 'demo-org'");
        ensureColumn(c, "users", "district_id", "TEXT NOT NULL DEFAULT 'demo-district'");
        ensureColumn(c, "users", "failed_login_attempts", "INTEGER NOT NULL DEFAULT 0");
        ensureColumn(c, "users", "locked_until", "TEXT");
        ensureColumn(c, "users", "phone", "TEXT NOT NULL DEFAULT ''");
        ensureColumn(c, "users", "display_name", "TEXT NOT NULL DEFAULT ''");
        ensureColumn(c, "users", "created_at", "TEXT NOT NULL DEFAULT ''");
        ensureColumn(c, "users", "verified_at", "TEXT");

        for (String table : new String[]{"requests", "resources", "donations", "audit_events"}) {
            ensureColumn(c, table, "organization_id", "TEXT NOT NULL DEFAULT 'demo-org'");
            ensureColumn(c, table, "district_id", "TEXT NOT NULL DEFAULT 'demo-district'");
        }
        ensureColumn(c, "audit_events", "target_type", "TEXT");
        ensureColumn(c, "audit_events", "target_id", "TEXT");
        ensureColumn(c, "audit_events", "before_after", "TEXT");
        ensureColumn(c, "audit_events", "reason", "TEXT");
        ensureColumn(c, "audit_events", "request_id", "TEXT");
        ensureColumn(c, "audit_events", "source_ip", "TEXT");
        ensureColumn(c, "audit_events", "actor_organization_id", "TEXT");

        try (Statement st = c.createStatement()) {
            st.executeUpdate("CREATE INDEX IF NOT EXISTS requests_scope_idx ON requests(organization_id,district_id,created_at)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS resources_scope_idx ON resources(organization_id,district_id)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS donations_scope_idx ON donations(organization_id,district_id)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS audit_scope_idx ON audit_events(organization_id,at)");
        }
    }

    private void migrateAuditHashChain(Connection c) throws SQLException {
        ensureColumn(c, "audit_events", "prev_hash", "TEXT");
        ensureColumn(c, "audit_events", "record_hash", "TEXT");

        String selectSql = "SELECT id,at,actor,action,details FROM audit_events ORDER BY rowid ASC";
        String updateSql = "UPDATE audit_events SET prev_hash=?,record_hash=? WHERE id=?";
        String previousHash = AuditHashChain.GENESIS_HASH;
        try (Statement select = c.createStatement();
             ResultSet rows = select.executeQuery(selectSql);
             PreparedStatement update = c.prepareStatement(updateSql)) {
            while (rows.next()) {
                String id = rows.getString("id");
                String at = rows.getString("at");
                String actor = rows.getString("actor");
                String action = rows.getString("action");
                String details = rows.getString("details");
                String recordHash = AuditHashChain.hash(previousHash, id, at, actor, action, details);
                update.setString(1, previousHash);
                update.setString(2, recordHash);
                update.setString(3, id);
                update.executeUpdate();
                previousHash = recordHash;
            }
        }
    }

    private void migrateRequestTriage(Connection c) throws SQLException {
        ensureColumn(c, "requests", "priority_score", "INTEGER NOT NULL DEFAULT 0");
        ensureColumn(c, "requests", "score_breakdown", "TEXT NOT NULL DEFAULT ''");
        ensureColumn(c, "requests", "source", "TEXT NOT NULL DEFAULT 'WEB'");
    }

    /** Nullable private-tracking contact so residents/guests can find only their own ticket. */
    private void migrateRequestPrivacy(Connection c) throws SQLException {
        ensureColumn(c, "requests", "email", "TEXT");
    }

    private void migrateHomeServices(Connection c) throws SQLException {
        try (Statement st = c.createStatement()) {
            st.executeUpdate("CREATE TABLE IF NOT EXISTS service_listings (" +
                    "id TEXT PRIMARY KEY," +
                    "provider_username TEXT NOT NULL REFERENCES users(username)," +
                    "provider_name TEXT NOT NULL," +
                    "category TEXT NOT NULL," +
                    "title TEXT NOT NULL," +
                    "description TEXT NOT NULL," +
                    "area TEXT NOT NULL," +
                    "phone TEXT NOT NULL," +
                    "pkr_min INTEGER NOT NULL," +
                    "pkr_max INTEGER NOT NULL," +
                    "status TEXT NOT NULL DEFAULT 'PENDING'," +
                    "created_at TEXT NOT NULL," +
                    "organization_id TEXT NOT NULL DEFAULT 'demo-org'," +
                    "district_id TEXT NOT NULL DEFAULT 'demo-district')");
            st.executeUpdate("CREATE TABLE IF NOT EXISTS home_service_requests (" +
                    "id TEXT PRIMARY KEY," +
                    "listing_id TEXT NOT NULL REFERENCES service_listings(id)," +
                    "category TEXT NOT NULL," +
                    "issue TEXT NOT NULL," +
                    "customer_username TEXT," +
                    "customer_name TEXT NOT NULL," +
                    "customer_phone TEXT NOT NULL DEFAULT ''," +
                    "address TEXT NOT NULL," +
                    "preferred_time TEXT NOT NULL DEFAULT ''," +
                    "estimated_pkr_min INTEGER NOT NULL," +
                    "estimated_pkr_max INTEGER NOT NULL," +
                    "status TEXT NOT NULL DEFAULT 'REQUESTED'," +
                    "provider_username TEXT NOT NULL," +
                    "created_at TEXT NOT NULL," +
                    "accepted_at TEXT," +
                    "completed_at TEXT," +
                    "customer_email TEXT NOT NULL DEFAULT ''," +
                    "organization_id TEXT NOT NULL DEFAULT 'demo-org'," +
                    "district_id TEXT NOT NULL DEFAULT 'demo-district')");
            // Legacy databases created before private booking tracking may lack the column.
            ensureColumn(c, "home_service_requests", "customer_email", "TEXT NOT NULL DEFAULT ''");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS listings_status_cat_idx ON service_listings(status,category)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS listings_provider_idx ON service_listings(provider_username)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS home_reqs_listing_status_idx ON home_service_requests(listing_id,status)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS home_reqs_customer_idx ON home_service_requests(customer_username)");
        }
    }

    /** Additive indexes for the hot read paths (queue, expiry sweeps, session lookup). */
    private void addPerformanceIndexes(Connection c) throws SQLException {
        try (Statement st = c.createStatement()) {
            st.executeUpdate("CREATE INDEX IF NOT EXISTS requests_status_created_idx ON requests(status, created_at)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS requests_score_idx ON requests(priority_score)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS resources_avail_area_idx ON resources(available, area)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS donations_expires_idx ON donations(expires_at)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS otp_expires_idx ON otp_challenges(expires_at)");
            st.executeUpdate("CREATE INDEX IF NOT EXISTS home_reqs_provider_status_idx ON home_service_requests(provider_username, status)");
        }
    }

    private void applyMigration(Connection c, int version, Migration migration) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement("SELECT 1 FROM schema_migrations WHERE version=?")) {
            ps.setInt(1, version);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) return;
            }
        }
        migration.apply(c);
        try (PreparedStatement ps = c.prepareStatement("INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)")) {
            ps.setInt(1, version);
            ps.setString(2, java.time.Instant.now().toString());
            ps.executeUpdate();
        }
    }

    private void ensureColumn(Connection c, String table, String column, String definition) throws SQLException {
        try (Statement st = c.createStatement();
             ResultSet rs = st.executeQuery("PRAGMA table_info(" + table + ")")) {
            while (rs.next()) {
                if (column.equalsIgnoreCase(rs.getString("name"))) return;
            }
        }
        try (Statement st = c.createStatement()) {
            st.executeUpdate("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition);
        }
    }

    private void insertIfMissing(Connection c, String sql, String... values) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) ps.setString(i + 1, values[i]);
            ps.executeUpdate();
        }
    }

    @FunctionalInterface
    private interface Migration {
        void apply(Connection connection) throws SQLException;
    }
}
