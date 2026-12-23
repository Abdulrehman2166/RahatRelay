package com.rahatrelay.service;

import com.rahatrelay.model.NeedType;
import com.rahatrelay.model.RequestStatus;
import com.rahatrelay.model.RescueRequest;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class TriageServiceTest {
    private final TriageService triage = new TriageService();

    @Test
    void scoresAndExplainsMedicalVulnerabilityUrgencyHouseholdAndWait() {
        Instant now = Instant.parse("2026-01-01T00:12:00Z");
        RescueRequest request = request(NeedType.MEDICAL, true, true, false,
                "Someone trapped", 5, now.minusSeconds(12 * 60L));

        TriageResult result = triage.score(request, now);

        assertEquals(94, result.score());
        assertEquals(java.util.List.of(
                "Medical (+35)",
                "Children present (+25)",
                "Urgent / trapped need (+20)",
                "Household size (5: +2)",
                "Wait 12m (+12)"
        ), result.breakdown());
    }

    @Test
    void capsWaitContributionAndOverallScoreAtOneHundred() {
        Instant now = Instant.parse("2026-01-01T01:00:00Z");
        RescueRequest request = request(NeedType.MEDICAL, true, true, true,
                "Urgent", 30, now.minusSeconds(60 * 60L));

        TriageResult result = triage.score(request, now);

        assertEquals(100, result.score());
        assertTrue(result.breakdown().contains("Wait 60m (+20)"));
    }

    private RescueRequest request(NeedType need, boolean medical, boolean children, boolean elderly,
                                  String notes, int household, Instant createdAt) {
        return new RescueRequest(UUID.randomUUID(), "Gulshan", "Sector A", household, need,
                medical, children, elderly, notes, RequestStatus.PENDING, createdAt, null);
    }
}
