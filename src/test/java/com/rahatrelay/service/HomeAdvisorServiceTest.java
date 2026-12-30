package com.rahatrelay.service;

import com.rahatrelay.model.ListingCategory;
import com.rahatrelay.model.ListingStatus;
import com.rahatrelay.model.ServiceListing;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class HomeAdvisorServiceTest {
    private final HomeAdvisorService advisor = new HomeAdvisorService();

    @Test
    void detectsCategoriesAndLanguagesAcrossEnglishUrduAndRomanUrdu() {
        assertEquals(ListingCategory.PLUMBING, HomeAdvisorService.detectCategory("Kitchen tap is leaking"));
        assertEquals(ListingCategory.ELECTRICAL, HomeAdvisorService.detectCategory("ساکٹ میں بجلی نہیں آ رہی"));
        assertEquals(ListingCategory.SANITARY, HomeAdvisorService.detectCategory("toilet flush band hai"));
        assertEquals(ListingCategory.APPLIANCE, HomeAdvisorService.detectCategory("geyser garam nahi karta"));
        assertEquals(HomeAdvisorService.LANG_UR, HomeAdvisorService.resolveLanguage("auto", "نل سے پانی ٹپک رہا ہے"));
        assertEquals(HomeAdvisorService.LANG_ROMAN, HomeAdvisorService.resolveLanguage("auto", "pani tap se tipta hai"));
        assertEquals(HomeAdvisorService.LANG_EN, HomeAdvisorService.resolveLanguage("auto", "flickering light in bedroom"));
    }

    @Test
    void producesLocalizedDiyStepsAndPkrEstimate() {
        Map<String, Object> map = advisor.adviseAsMap("Leaking kitchen tap", "AUTO", "auto", List.of());
        assertTrue((Boolean) map.get("diyAllowed"));
        assertEquals("PLUMBING", map.get("category"));
        assertEquals(HomeAdvisorService.LANG_EN, map.get("language"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> steps = (List<Map<String, Object>>) map.get("steps");
        assertTrue(steps.size() >= 3 && steps.size() <= 5);
        assertTrue(String.valueOf(steps.get(0).get("text")).contains("valve"));

        @SuppressWarnings("unchecked")
        Map<String, Object> estimate = (Map<String, Object>) map.get("estimate");
        assertEquals("PKR", estimate.get("currency"));
        int partsMin = (Integer) estimate.get("partsMin");
        int laborMin = (Integer) estimate.get("laborMin");
        assertEquals(partsMin + laborMin, estimate.get("totalMin"));
        assertTrue((Integer) estimate.get("totalMax") >= (Integer) estimate.get("totalMin"));
        assertTrue((Integer) estimate.get("totalMin") > 0);
    }

    @Test
    void givesUrduAndRomanUrduGuidance() {
        Map<String, Object> urdu = advisor.adviseAsMap("نل سے پانی ٹپک رہا ہے", "AUTO", "auto", List.of());
        assertEquals(HomeAdvisorService.LANG_UR, urdu.get("language"));
        assertTrue(String.valueOf(urdu.get("diagnosis")).contains("پانی"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> urduSteps = (List<Map<String, Object>>) urdu.get("steps");
        assertTrue(String.valueOf(urduSteps.get(0).get("text")).contains("والو"));

        Map<String, Object> roman = advisor.adviseAsMap("tap se pani tipta hai", "AUTO", "auto", List.of());
        assertEquals(HomeAdvisorService.LANG_ROMAN, roman.get("language"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> romanSteps = (List<Map<String, Object>>) roman.get("steps");
        assertTrue(String.valueOf(romanSteps.get(0).get("text")).contains("valve"));
    }

    @Test
    void dangerousIssuesBlockDiyAndGiveEmergencySteps() {
        for (String issue : List.of("sparks from socket", "gas leak smell in kitchen", "بجلی کا کرنٹ لگ رہا ہے",
                "wall collapsing after rain")) {
            Map<String, Object> advice = advisor.adviseAsMap(issue, "AUTO", "auto", List.of());
            assertEquals("CALL_PROFESSIONAL", advice.get("safetyLevel"), issue);
            assertFalse((Boolean) advice.get("diyAllowed"), issue);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> parts = (List<Map<String, Object>>) advice.get("parts");
            assertTrue(parts.isEmpty(), "No DIY parts for hazardous work");
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> steps = (List<Map<String, Object>>) advice.get("steps");
            assertTrue(steps.size() >= 3);
        }
    }

    @Test
    void matchesApprovedProvidersByCategory() {
        ServiceListing electric = new ServiceListing("L1", "electrician", "Raza Electrical", ListingCategory.ELECTRICAL,
                "Wiring", "Safe wiring", "Sector A", "+923001112233", 800, 3000, ListingStatus.APPROVED, Instant.now());
        ServiceListing plumber = new ServiceListing("L2", "plumber", "Zainab Plumbing", ListingCategory.PLUMBING,
                "Taps", "Tap repair", "Sector B", "+923002223344", 700, 2000, ListingStatus.APPROVED, Instant.now());
        Map<String, Object> advice = advisor.adviseAsMap("Leaking tap", "AUTO", "en", List.of(electric, plumber));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> listings = (List<Map<String, Object>>) advice.get("listings");
        assertEquals(1, listings.size());
        assertEquals("L2", listings.get(0).get("id"));
        assertEquals("Zainab Plumbing", listings.get(0).get("providerName"));
    }
}
