package com.rahatrelay.service;

import com.rahatrelay.fake.FakeClock;
import com.rahatrelay.fake.FakeNetwork;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.NeedType;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class RahatAiServiceTest {
    @TempDir
    Path tempDir;

    private RahatAiService ai(String dbName, RahatAiService.LlmGateway gateway, boolean configured) {
        Database db = new Database(tempDir.resolve(dbName).toString());
        db.init();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        var audit = new AuditService(new SqliteAuditRepository(db), new FakeClock(now));
        var reqRepo = new SqliteRequestRepository(db);
        var resRepo = new SqliteResourceRepository(db);
        var donRepo = new SqliteDonationRepository(db);
        var reqService = new RequestService(reqRepo, new FakeClock(now), new FakeNetwork(true), audit, new EventBus<>());
        var expiry = new ExpiryService(donRepo, reqRepo, new FakeClock(now), audit, new EventBus<>());
        return new RahatAiService(reqService, resRepo, donRepo, new SqliteAuditRepository(db),
                new FloodRoutingService(), expiry, new TriageService(), new FakeClock(now), gateway, configured);
    }

    @Test
    void offlineExtractionUnderstandsEnglishUrduAndRomanUrdu() {
        RahatAiService ai = ai("intake.db", null, false);
        Map<String, Object> en = RahatAiService.extractIntakeSlots(
                "We are 5 people in Sector A near the school, need food and clean water, one child with us", Map.of());
        assertEquals("Sector A", en.get("sector"));
        assertEquals(5, en.get("householdSize"));
        assertEquals("FOOD", en.get("needType"));
        assertEquals(true, en.get("childrenFlag"));
        assertEquals(true, RahatAiService.extractIntakeSlots("My mother is sick and needs medicine", en).get("medicalFlag"));

        Map<String, Object> ur = RahatAiService.extractIntakeSlots(
                "سیکٹر بی میں ۴ افراد ہیں، پانی بڑھ رہا ہے، بچے پھنسے ہیں", Map.of());
        assertEquals("Sector B", ur.get("sector"));
        assertEquals(4, ur.get("householdSize"));
        assertEquals("RESCUE", ur.get("needType"));
        assertEquals(true, ur.get("childrenFlag"));

        Map<String, Object> roman = RahatAiService.extractIntakeSlots(
                "Sector C mein 3 log hain, pani ghar mein aa raha hai, bachao chahiye", Map.of());
        assertEquals("Sector C", roman.get("sector"));
        assertEquals(3, roman.get("householdSize"));
        assertEquals("RESCUE", roman.get("needType"));

        assertEquals("ur", RahatAiService.resolveLanguage("auto", "مدد چاہیے"));
        assertEquals("roman-ur", RahatAiService.resolveLanguage("auto", "madad chahiye"));
    }

    @Test
    void copilotAnswersAreGroundedInLiveDatabaseSnapshots() {
        RahatAiService ai = ai("copilot.db", null, false);
        RahatAiService.ChatResponse res = ai.chat(new RahatAiService.ChatRequest(
                RahatAiService.MODE_COPILOT, "en", "How many boats are available?", List.of(), Map.of()));
        assertNotNull(res.reply());
        assertFalse(res.reply().isBlank());
        assertTrue(res.reply().toLowerCase().contains("boat") || res.dataReferences() != null);
        assertEquals(RahatAiService.ENGINE_OFFLINE, res.engineUsed());
    }

    @Test
    void fallsBackToOfflineEngineWhenLlmFails() {
        RahatAiService.LlmGateway failing = (system, payload) -> {
            throw new IllegalStateException("No internet");
        };
        RahatAiService ai = ai("fallback.db", failing, true);
        RahatAiService.ChatResponse res = ai.chat(new RahatAiService.ChatRequest(
                RahatAiService.MODE_RESIDENT, "auto", "Sector A, 3 people, need rescue", List.of(), Map.of()));
        assertEquals(RahatAiService.ENGINE_OFFLINE, res.engineUsed());
        assertEquals("Sector A", res.extractedSlots().get("sector"));
        assertEquals(3, res.extractedSlots().get("householdSize"));
        assertEquals("RESCUE", res.extractedSlots().get("needType"));
        assertNotNull(res.reply());
    }

    @Test
    void homeHelpCarriesSafetyFirstPlanAndLiveSuggestedServices() {
        Database db = new Database(tempDir.resolve("home-ai.db").toString());
        db.init();
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        var audit = new AuditService(new SqliteAuditRepository(db), new FakeClock(now));
        var reqRepo = new SqliteRequestRepository(db);
        var resRepo = new SqliteResourceRepository(db);
        var donRepo = new SqliteDonationRepository(db);
        var listingRepo = new SqliteServiceListingRepository(db);
        var reqService = new RequestService(reqRepo, new FakeClock(now), new FakeNetwork(true), audit, new EventBus<>());
        var expiry = new ExpiryService(donRepo, reqRepo, new FakeClock(now), audit, new EventBus<>());
        new AuthService(new SqliteUserRepository(db), new PasswordHasher())
                .register("plumber", "plumber123", "Sara Plumber", UserRole.PROVIDER);
        var booking = new HomeBookingService(listingRepo, new SqliteHomeRequestRepository(db), audit, new FakeClock(now));
        booking.createListing("plumber", "Sara Plumber", "PLUMBING", "Kitchen Tap Repair",
                "Certified tap and leak repairs", "Sector A", "+923001112233", 500, 1500, true);
        var ai = new RahatAiService(reqService, resRepo, donRepo, new SqliteAuditRepository(db),
                new FloodRoutingService(), expiry, new TriageService(), new FakeClock(now), null, false,
                () -> listingRepo.findApproved(null, null));

        RahatAiService.ChatResponse safe = ai.chat(new RahatAiService.ChatRequest(
                RahatAiService.MODE_RESIDENT, "auto", "Kitchen tap is leaking", List.of(), Map.of()));
        assertEquals("DIY_SAFE", safe.safetyLevel());
        assertNotNull(safe.solutionPlan());
        assertEquals("PLUMBING", safe.solutionPlan().get("category"));
        assertTrue(safe.solutionPlan().containsKey("whatToDoNow"));
        assertTrue(safe.solutionPlan().containsKey("howToSolve"));
        assertTrue(safe.solutionPlan().containsKey("toolsAndParts"));
        assertTrue(safe.solutionPlan().containsKey("estimatedPkrRange"));
        assertEquals(1, safe.suggestedServices().size());
        assertEquals("Kitchen Tap Repair", safe.suggestedServices().get(0).get("title"));
        assertEquals("Sector A", safe.suggestedServices().get(0).get("area"));

        RahatAiService.ChatResponse danger = ai.chat(new RahatAiService.ChatRequest(
                RahatAiService.MODE_RESIDENT, "auto", "Gas leak smell in the kitchen", List.of(), Map.of()));
        assertEquals("CALL_PROFESSIONAL", danger.safetyLevel());
        assertEquals(false, danger.solutionPlan().get("diyAllowed"));
        assertTrue(danger.reply().contains("CALL_PROFESSIONAL"));

        RahatAiService.ChatResponse rescue = ai.chat(new RahatAiService.ChatRequest(
                RahatAiService.MODE_RESIDENT, "auto", "Sector A, 3 people, need rescue", List.of(), Map.of()));
        assertEquals("CALL_PROFESSIONAL", rescue.safetyLevel());
        assertNotNull(rescue.solutionPlan());
        assertEquals("RESCUE", rescue.solutionPlan().get("category"));
        assertEquals("Sector A", rescue.extractedSlots().get("sector"));
    }
}
