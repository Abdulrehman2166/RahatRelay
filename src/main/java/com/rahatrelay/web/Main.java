package com.rahatrelay.web;

import com.rahatrelay.model.*;
import com.rahatrelay.repository.*;
import com.rahatrelay.service.AuthService;
import com.rahatrelay.service.PasswordHasher;

import java.time.Instant;
import java.util.UUID;

public class Main {
    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : 8080;
        Database db = new Database("rahatrelay.db");
        db.init();
        seed(db);

        ApiServer server = new ApiServer(port, db);
        server.start();
        System.out.println("RahatRelay server running on http://localhost:" + server.port());
        System.out.println("Press Ctrl+C to stop.");
    }

    private static void seed(Database db) {
        SqliteResourceRepository resources = new SqliteResourceRepository(db);
        SqliteDonationRepository donations = new SqliteDonationRepository(db);
        SqliteRequestRepository requests = new SqliteRequestRepository(db);
        SqliteUserRepository users = new SqliteUserRepository(db);

        if (resources.findAll().isEmpty()) {
            resources.save(new Resource("BOAT-01", "Boat 01", ResourceType.BOAT, "Sector A", true, null));
            resources.save(new Resource("BOAT-02", "Boat 02", ResourceType.BOAT, "Sector B", true, null));
            resources.save(new Resource("VAN-01", "Relief Van 01", ResourceType.VEHICLE, "Sector C", true, null));
            resources.save(new Resource("TEAM-01", "Medical Team 01", ResourceType.MEDICAL_TEAM, "Sector A", true, null));
        }
        if (donations.findAll().isEmpty()) {
            donations.save(new Donation("DON-501", "Al-Khair NGO", "Food", 40, 40, Instant.now().minusSeconds(3600), Instant.now().plusSeconds(6 * 3600)));
            donations.save(new Donation("DON-502", "City Bakery", "Food", 20, 20, Instant.now().minusSeconds(1800), Instant.now().plusSeconds(4 * 3600)));
        }
        if (requests.findAll().isEmpty()) {
            requests.save(new RescueRequest(UUID.randomUUID(), "Street 4, near Govt School", "Sector A", 6, NeedType.MEDICAL,
                    true, true, false, "Water rising", RequestStatus.PENDING, Instant.now().minusSeconds(1200), null));
        }
        // Default demo users (hashed)
        AuthService auth = new AuthService(users, new PasswordHasher());
        if (users.findByUsername("admin").isEmpty()) auth.register("admin", "admin123", UserRole.ADMIN);
        if (users.findByUsername("coord").isEmpty()) auth.register("coord", "coord123", UserRole.COORDINATOR);
        if (users.findByUsername("volunteer").isEmpty()) auth.register("volunteer", "vol123", UserRole.VOLUNTEER);
    }
}
