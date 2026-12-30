package com.rahatrelay.web;

import com.rahatrelay.model.*;
import com.rahatrelay.repository.*;
import com.rahatrelay.service.AuthService;
import com.rahatrelay.service.PasswordHasher;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public class Main {
    public static void main(String[] args) throws Exception {
        String portEnv = System.getenv("PORT");
        int port = args.length > 0 ? Integer.parseInt(args[0])
                : (portEnv != null && !portEnv.isBlank() ? Integer.parseInt(portEnv.trim()) : 8080);
        String hostEnv = System.getenv("HOST");
        String host = (hostEnv != null && !hostEnv.isBlank()) ? hostEnv.trim()
                : (portEnv != null && !portEnv.isBlank() ? "0.0.0.0" : "127.0.0.1");
        String dbEnv = System.getenv("DB_PATH");
        String dbPath = (dbEnv != null && !dbEnv.isBlank()) ? dbEnv.trim() : "rahatrelay.db";

        Database db = new Database(dbPath);
        db.init();
        seed(db);

        ApiServer server = new ApiServer(host, port, db, dbPath);
        server.start();
        System.out.println("RahatRelay server running on http://" + host + ":" + server.port() + " (db=" + dbPath + ")");
        System.out.println("Press Ctrl+C to stop.");
    }

    private static void seed(Database db) {
        SqliteResourceRepository resources = new SqliteResourceRepository(db);
        SqliteDonationRepository donations = new SqliteDonationRepository(db);
        SqliteRequestRepository requests = new SqliteRequestRepository(db);
        SqliteUserRepository users = new SqliteUserRepository(db);
        SqliteServiceListingRepository listings = new SqliteServiceListingRepository(db);

        if (!hasRows(db, "resources")) {
            resources.save(new Resource("BOAT-01", "Boat 01", ResourceType.BOAT, "Sector A", true, null));
            resources.save(new Resource("BOAT-02", "Boat 02", ResourceType.BOAT, "Sector B", true, null));
            resources.save(new Resource("VAN-01", "Relief Van 01", ResourceType.VEHICLE, "Sector C", true, null));
            resources.save(new Resource("TEAM-01", "Medical Team 01", ResourceType.MEDICAL_TEAM, "Sector A", true, null));
        }
        if (!hasRows(db, "donations")) {
            Instant now = Instant.now();
            donations.save(new Donation("DON-501", "Al-Khair NGO", "Food", 40, 40, now.minusSeconds(3600), now.plusSeconds(6 * 3600)));
            donations.save(new Donation("DON-502", "City Bakery", "Food", 20, 20, now.minusSeconds(1800), now.plusSeconds(75 * 60)));
            donations.save(new Donation("DON-503", "Green Crescent Cold-Chain", "Infant Milk & Meds", 15, 15, now.minusSeconds(8 * 3600), now.minusSeconds(30 * 60)));
        }
        if (!hasRows(db, "requests")) {
            requests.save(new RescueRequest(UUID.randomUUID(), "Street 4, near Govt School", "Sector A", 6, NeedType.MEDICAL,
                    true, true, false, "Water rising", RequestStatus.PENDING, Instant.now().minusSeconds(1200), null));
        }

        AuthService auth = new AuthService(users, new PasswordHasher());
        ensureUser(auth, users, "admin", "admin123", "Ayesha Khan", UserRole.ADMIN);
        ensureUser(auth, users, "coord", "coord123", "Bilal Ahmed", UserRole.COORDINATOR);
        ensureUser(auth, users, "volunteer", "vol123", "Sara Malik", UserRole.VOLUNTEER);
        ensureUser(auth, users, "hotel", "hotel123", "Crescent Hotel & Kitchen", UserRole.DONOR);
        ensureUser(auth, users, "mart", "mart123", "Al-Noor Super Mart", UserRole.DONOR);
        ensureUser(auth, users, "electrician", "electric123", "Raza Electrical", UserRole.PROVIDER);
        ensureUser(auth, users, "plumber", "plumber123", "Zainab Plumbing", UserRole.PROVIDER);
        ensureUser(auth, users, "sanitary", "sanitary123", "Hamza Sanitary Works", UserRole.PROVIDER);
        ensureUser(auth, users, "technician", "tech123", "Faisal Appliance Care", UserRole.PROVIDER);

        if (!hasRows(db, "service_listings")) {
            Instant now = Instant.now();
            for (ServiceListing l : List.of(
                    new ServiceListing("LST-RAZA-01", "electrician", "Raza Electrical", ListingCategory.ELECTRICAL,
                            "Certified home wiring, sockets & fan repair", "Same-day safe wiring, socket, breaker, fan and light repairs. Free inspection with booking.",
                            "Sector A & B", "+923001112233", 800, 3500, ListingStatus.APPROVED, now),
                    new ServiceListing("LST-ZAINAB-01", "plumber", "Zainab Plumbing", ListingCategory.PLUMBING,
                            "Tap, mixer, pipe leak & drain clearing", "Leaking taps, blocked drains, U-trap cleaning and pipe joint sealing with genuine parts.",
                            "Sector A & C", "+923002223344", 700, 2800, ListingStatus.APPROVED, now),
                    new ServiceListing("LST-HAMZA-01", "sanitary", "Hamza Sanitary Works", ListingCategory.SANITARY,
                            "Toilet flush, commode fitting & bathroom hygiene", "Running toilets, cistern parts, silicone sealing and deep bathroom sanitation.",
                            "Sector B", "+923003334455", 600, 2500, ListingStatus.APPROVED, now),
                    new ServiceListing("LST-FAISAL-01", "technician", "Faisal Appliance Care", ListingCategory.APPLIANCE,
                            "Geyser, fridge, AC & washing machine service", "Trained technician for heaters, fridges, AC filters and washer maintenance.",
                            "Sector C", "+923004445566", 1200, 4500, ListingStatus.APPROVED, now),
                    new ServiceListing("LST-BILAL-01", "coord", "Bilal Civil & Paint", ListingCategory.CIVIL,
                            "Wall crack patching, plaster & interior paint", "Damp-proof patching, putty, primer and clean interior finishing after leak repair.",
                            "Sector A & B", "+923005556677", 2000, 6500, ListingStatus.APPROVED, now)
            )) {
                listings.insertIfAbsent(l);
            }
        }
    }

    /** Cheap startup existence probe: reads at most one row instead of loading the whole table. */
    private static boolean hasRows(Database db, String table) {
        try (Connection c = db.connect();
             PreparedStatement ps = c.prepareStatement("SELECT 1 FROM " + table + " LIMIT 1");
             ResultSet rs = ps.executeQuery()) {
            return rs.next();
        } catch (SQLException e) {
            throw new RuntimeException("Could not check whether " + table + " is seeded", e);
        }
    }

    private static void ensureUser(AuthService auth, SqliteUserRepository users,
                                   String username, String password, String displayName, UserRole role) {
        var existing = users.findByUsername(username);
        if (existing.isEmpty()) {
            auth.register(username, password, displayName, role);
        } else if (existing.get().displayName().isBlank()) {
            users.updateDisplayName(username, displayName);
        }
    }
}
