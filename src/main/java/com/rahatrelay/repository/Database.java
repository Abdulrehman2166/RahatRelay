package com.rahatrelay.repository;

import com.rahatrelay.exception.StorageException;

import java.sql.Connection;
import java.sql.DriverManager;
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
                st.execute("PRAGMA foreign_keys = ON");
                st.execute("PRAGMA busy_timeout = 3000");
            }
            return c;
        } catch (SQLException e) {
            throw new StorageException("Could not open database", e);
        }
    }

    public void init() {
        try (Connection c = connect(); Statement st = c.createStatement()) {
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
        } catch (SQLException e) {
            throw new StorageException("Could not initialize database", e);
        }
    }
}
