package com.rahatrelay.model;

import org.junit.jupiter.api.Test;
import java.time.Instant;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

class RescueRequestTest {
    @Test
    void priorityScoreRewardsMedicalAndVulnerability() {
        Instant now = Instant.parse("2026-01-01T01:00:00Z");
        RescueRequest r = new RescueRequest(UUID.randomUUID(), "Loc", "A", 4, NeedType.RESCUE,
                true, true, false, "", RequestStatus.PENDING, Instant.parse("2026-01-01T00:00:00Z"), null);
        int score = r.priorityScore(now);
        // medical 100 + children 25 + household 8 + wait 20 (capped)
        assertEquals(153, score);
    }

    @Test
    void rejectsInvalidHousehold() {
        assertThrows(IllegalArgumentException.class, () ->
            new RescueRequest(UUID.randomUUID(), "Loc", "A", 0, NeedType.FOOD,
                    false, false, false, "", RequestStatus.PENDING, Instant.now(), null));
    }
}
