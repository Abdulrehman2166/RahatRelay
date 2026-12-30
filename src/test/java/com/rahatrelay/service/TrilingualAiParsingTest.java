package com.rahatrelay.service;

import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Verifies the offline trilingual NLP engine inside RahatAiService:
 *   - English
 *   - Urdu script (اردو)
 *   - Roman Urdu (transliterated Urdu written in Latin script)
 *
 * Tests slot extraction (sector, landmark, householdSize, needType, flags),
 * language detection, and "computeMissingSlots" completeness checks.
 * No DB, no network, no external dependency — all tests are deterministic.
 */
class TrilingualAiParsingTest {

    // ── Helpers ──────────────────────────────────────────────────────────────
    private static Map<String, Object> slots(String message) {
        return RahatAiService.extractIntakeSlots(message, Map.of());
    }
    private static String lang(String text) {
        return RahatAiService.resolveLanguage("auto", text);
    }

    // ══════════════════════════════════════════════════════════════════════════
    // A. Language detection
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    void detectsUrduScript() {
        assertEquals("ur", lang("مدد چاہیے، پانی آ رہا ہے"));
        assertEquals("ur", lang("سیکٹر اے میں بچے پھنسے ہیں"));
        assertEquals("ur", lang("ہم چھ افراد ہیں، امی بیمار ہیں"));
    }

    @Test
    void detectsRomanUrdu() {
        assertEquals("roman-ur", lang("paani ghar mein ghus gaya hai, ammi bimar hain"));
        assertEquals("roman-ur", lang("bachao chahiye, 5 log hain Sector B mein"));
        assertEquals("roman-ur", lang("nal tipta hai aur ganda pani aa raha hai"));
        assertEquals("roman-ur", lang("bijli ki changari nikal rahi hai"));
    }

    @Test
    void detectsEnglish() {
        assertEquals("en", lang("We need urgent food supplies for 7 people"));
        assertEquals("en", lang("Send a boat to Sector A near the canal"));
        assertEquals("en", lang("The roof is leaking and my grandmother is here"));
    }

    @Test
    void explicitLangParameterOverridesAutoDetect() {
        assertEquals("en", RahatAiService.resolveLanguage("en", "paani"));
        assertEquals("ur", RahatAiService.resolveLanguage("ur", "water"));
        assertEquals("roman-ur", RahatAiService.resolveLanguage("roman-ur", "water"));
    }

    // ══════════════════════════════════════════════════════════════════════════
    // B. English slot extraction
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    void english_fullRescueRequest() {
        Map<String, Object> s = slots("7 people trapped on the roof, Sector A near canal, need rescue, one pregnant woman");
        assertEquals("Sector A", s.get("sector"));
        assertEquals(7, s.get("householdSize"));
        assertEquals("RESCUE", s.get("needType"));
        assertEquals(true, s.get("medicalFlag")); // pregnant = medical
    }

    @Test
    void english_foodAndChildren() {
        Map<String, Object> s = slots("We are a family of 5 in Sector C bakery area, kids are very hungry");
        assertEquals("Sector C", s.get("sector"));
        assertEquals(5, s.get("householdSize"));
        assertEquals("FOOD", s.get("needType"));
        assertEquals(true, s.get("childrenFlag"));
    }

    @Test
    void english_medicalWithElderly() {
        Map<String, Object> s = slots("My grandmother needs insulin urgently, we are 3 people in Sector D near the mosque");
        assertEquals("Sector D", s.get("sector"));
        assertEquals(3, s.get("householdSize"));
        assertEquals(true, s.get("medicalFlag"));
        assertEquals(true, s.get("elderlyFlag"));
    }

    @Test
    void english_shelterRequest() {
        Map<String, Object> s = slots("12 people need shelter and blankets, Sector B river area");
        assertEquals("Sector B", s.get("sector"));
        assertEquals(12, s.get("householdSize"));
        assertEquals("SHELTER", s.get("needType"));
    }

    @Test
    void english_wordNumbersWork() {
        Map<String, Object> s = slots("eight people family of eight in Sector A");
        assertEquals(8, s.get("householdSize"));
    }

    // ══════════════════════════════════════════════════════════════════════════
    // C. Urdu script slot extraction
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    void urdu_rescueWithChildrenAndSector() {
        Map<String, Object> s = slots("سیکٹر بی میں ۴ افراد ہیں، پانی بڑھ رہا ہے، بچے پھنسے ہیں");
        assertEquals("Sector B", s.get("sector"));
        assertEquals(4, s.get("householdSize"));
        assertEquals("RESCUE", s.get("needType"));
        assertEquals(true, s.get("childrenFlag"));
    }

    @Test
    void urdu_medicalWithElderly() {
        Map<String, Object> s = slots("ہمارے گھر میں ۶ لوگ ہیں، امی بہت بیمار ہیں اور دوا ختم ہو گئی ہے");
        assertEquals(6, s.get("householdSize"));
        assertEquals(true, s.get("medicalFlag"));
        // ammi detected as elderly
        assertEquals(true, s.get("elderlyFlag"));
    }

    @Test
    void urdu_foodRequest() {
        Map<String, Object> s = slots("سیکٹر سی میں ہم پانچ افراد ہیں، کھانا اور پانی چاہیے");
        assertEquals("Sector C", s.get("sector"));
        assertEquals(5, s.get("householdSize"));
        assertEquals("FOOD", s.get("needType"));
    }

    @Test
    void urdu_sectorFromUrduLetters() {
        // Urdu letters for sector: اے=A, بی=B, سی=C, ڈی=D
        Map<String, Object> sA = slots("سیکٹر اے میں ہیں");
        assertEquals("Sector A", sA.get("sector"));
        Map<String, Object> sD = slots("سیکٹر ڈی کے گھر میں ہیں");
        assertEquals("Sector D", sD.get("sector"));
    }

    // ══════════════════════════════════════════════════════════════════════════
    // D. Roman Urdu slot extraction
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    void romanUrdu_rescueWithChildrenAndMedical() {
        Map<String, Object> s = slots("Sector C mein 3 log hain, pani ghar mein aa raha hai, bachao chahiye");
        assertEquals("Sector C", s.get("sector"));
        assertEquals(3, s.get("householdSize"));
        assertEquals("RESCUE", s.get("needType"));
    }

    @Test
    void romanUrdu_medicalFlags() {
        Map<String, Object> s = slots("paani ghar mein ghus gaya hai, ammi bimar hain, dawai chahiye");
        assertEquals(true, s.get("medicalFlag"));
        assertEquals(true, s.get("elderlyFlag")); // ammi = elderly
    }

    @Test
    void romanUrdu_foodWithChildren() {
        Map<String, Object> s = slots("Sector B mein 7 log hain, bacha hay, khanay aur paani ki zaroorat hay");
        assertEquals("Sector B", s.get("sector"));
        assertEquals(7, s.get("householdSize"));
        assertEquals(true, s.get("childrenFlag"));
        assertEquals("FOOD", s.get("needType"));
    }

    @Test
    void romanUrdu_wordNumbersWork() {
        Map<String, Object> s = slots("paanch log hain Sector A nahar ke paas");
        assertEquals(5, s.get("householdSize"));
        assertEquals("Sector A", s.get("sector"));
    }

    @Test
    void romanUrdu_elderlyDetectedViaBuzurgKeywords() {
        Map<String, Object> s = slots("mere ghar mein 4 log hain, dada beemar hain, dawa chahiye");
        assertEquals(4, s.get("householdSize"));
        assertEquals(true, s.get("elderlyFlag")); // dada = elderly
        assertEquals(true, s.get("medicalFlag"));
    }

    // ══════════════════════════════════════════════════════════════════════════
    // E. Missing slots detection
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    void missingSlots_allFourRequiredWhenEmpty() {
        java.util.List<String> missing = RahatAiService.computeMissingSlots(slots(""));
        assertTrue(missing.contains("sector"));
        assertTrue(missing.contains("landmark"));
        assertTrue(missing.contains("householdSize"));
        assertTrue(missing.contains("needType"));
    }

    @Test
    void missingSlots_noneWhenAllProvided() {
        Map<String, Object> full = new java.util.HashMap<>(Map.of(
                "sector",        "Sector A",
                "landmark",      "near the school",
                "householdSize", 4,
                "needType",      "RESCUE"
        ));
        java.util.List<String> missing = RahatAiService.computeMissingSlots(full);
        assertTrue(missing.isEmpty());
    }

    @Test
    void missingSlots_partialFillShowsRemainingSlots() {
        Map<String, Object> partial = slots("5 people in Sector B need rescue");
        // sector + householdSize + needType should be filled; landmark missing
        java.util.List<String> missing = RahatAiService.computeMissingSlots(partial);
        assertFalse(missing.contains("sector"));
        assertFalse(missing.contains("householdSize"));
        assertFalse(missing.contains("needType"));
        assertTrue(missing.contains("landmark")); // no specific landmark given
    }

    // ══════════════════════════════════════════════════════════════════════════
    // F. Cumulative slot merging across conversation turns
    // ══════════════════════════════════════════════════════════════════════════

    @Test
    void cumulativeExtraction_mergesAcrossTurns() {
        // Turn 1: sector + size
        Map<String, Object> turn1 = RahatAiService.extractIntakeSlots(
                "We are 5 people in Sector A", Map.of());
        assertEquals("Sector A", turn1.get("sector"));
        assertEquals(5, turn1.get("householdSize"));
        assertNull(turn1.get("needType")); // not yet given

        // Turn 2: need type + flags (carrying previous slots forward)
        Map<String, Object> turn2 = RahatAiService.extractIntakeSlots(
                "We need food and my children are with me", turn1);
        assertEquals("Sector A", turn2.get("sector")); // preserved
        assertEquals(5, turn2.get("householdSize"));   // preserved
        assertEquals("FOOD", turn2.get("needType"));
        assertEquals(true, turn2.get("childrenFlag"));
    }
}
