package com.rahatrelay.repository;

import com.rahatrelay.model.AccountStatus;
import com.rahatrelay.model.UserRole;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;

import static org.junit.jupiter.api.Assertions.*;

class DatabaseMigrationTest {
    @TempDir
    Path tempDir;

    @Test
    void upgradesLegacyDatabaseWithoutLosingUsersAndCanRunMoreThanOnce() throws Exception {
        Database db = new Database(tempDir.resolve("legacy.db").toString());
        try (Connection c = db.connect(); Statement st = c.createStatement()) {
            st.executeUpdate("CREATE TABLE users(username TEXT PRIMARY KEY,role TEXT NOT NULL," +
                    "salt_base64 TEXT NOT NULL,hash_base64 TEXT NOT NULL)");
            st.executeUpdate("CREATE TABLE requests(id TEXT PRIMARY KEY,location TEXT NOT NULL,area TEXT NOT NULL," +
                    "household_size INTEGER NOT NULL,need TEXT NOT NULL,medical INTEGER NOT NULL,children INTEGER NOT NULL," +
                    "elderly INTEGER NOT NULL,notes TEXT,status TEXT NOT NULL,created_at TEXT NOT NULL,assigned_resource_id TEXT)");
            st.executeUpdate("CREATE TABLE resources(id TEXT PRIMARY KEY,name TEXT NOT NULL,type TEXT NOT NULL," +
                    "area TEXT NOT NULL,available INTEGER NOT NULL,assigned_request_id TEXT)");
            st.executeUpdate("CREATE TABLE donations(id TEXT PRIMARY KEY,donor_name TEXT NOT NULL,category TEXT NOT NULL," +
                    "total_boxes INTEGER NOT NULL,remaining_boxes INTEGER NOT NULL,prepared_at TEXT NOT NULL,expires_at TEXT NOT NULL)");
            st.executeUpdate("CREATE TABLE audit_events(id TEXT PRIMARY KEY,at TEXT NOT NULL,actor TEXT NOT NULL," +
                    "action TEXT NOT NULL,details TEXT NOT NULL)");
            try (PreparedStatement ps = c.prepareStatement(
                    "INSERT INTO users(username,role,salt_base64,hash_base64) VALUES(?,?,?,?)")) {
                ps.setString(1, "legacy-admin");
                ps.setString(2, UserRole.ADMIN.name());
                ps.setString(3, "salt");
                ps.setString(4, "hash");
                ps.executeUpdate();
            }
        }

        db.init();
        db.init();

        var user = new SqliteUserRepository(db).findByUsername("legacy-admin").orElseThrow();
        assertEquals(UserRole.ADMIN, user.role());
        assertEquals(AccountStatus.ACTIVE, user.status());
        assertEquals("demo-org", user.organizationId());
        try (Connection c = db.connect(); Statement st = c.createStatement()) {
            try (var sessions = st.executeQuery(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='sessions'")) {
                assertTrue(sessions.next());
            }
            try (var migrations = st.executeQuery("SELECT COUNT(*) FROM schema_migrations")) {
                assertTrue(migrations.next());
                assertEquals(6, migrations.getInt(1));
            }
            try (var tables = st.executeQuery(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('service_listings','home_service_requests')")) {
                assertTrue(tables.next());
                assertEquals(2, tables.getInt(1));
            }
        }
    }
}
