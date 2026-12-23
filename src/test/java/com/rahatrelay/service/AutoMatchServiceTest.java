package com.rahatrelay.service;

import com.rahatrelay.model.NeedType;
import com.rahatrelay.model.RequestStatus;
import com.rahatrelay.model.RescueRequest;
import com.rahatrelay.model.Resource;
import com.rahatrelay.model.ResourceType;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class AutoMatchServiceTest {
    private final AutoMatchService service = new AutoMatchService();

    @Test
    void prefersBestNeedFitAndSameAreaAmongAvailableResources() {
        RescueRequest request = request("Sector A", NeedType.MEDICAL);
        List<Resource> resources = List.of(
                new Resource("BOAT-1", "Boat 1", ResourceType.BOAT, "Sector A", true, null),
                new Resource("MED-2", "Medical Team 2", ResourceType.MEDICAL_TEAM, "Sector B", true, null),
                new Resource("MED-1", "Medical Team 1", ResourceType.MEDICAL_TEAM, "Sector A", true, null),
                new Resource("MED-0", "Medical Team 0", ResourceType.MEDICAL_TEAM, "Sector A", false, "req-9")
        );

        Optional<ResourceRecommendation> rec = service.recommend(request, resources);

        assertTrue(rec.isPresent());
        assertEquals("MED-1", rec.get().resource().id());
        assertEquals(120, rec.get().matchScore());
        assertTrue(rec.get().reason().contains("Sector A"));
    }

    @Test
    void fallsBackToOtherAreaOrEmptyWhenNoResourceAvailable() {
        RescueRequest request = request("Sector D", NeedType.RESCUE);
        List<Resource> resources = List.of(
                new Resource("BOAT-1", "Boat 1", ResourceType.BOAT, "Sector A", true, null),
                new Resource("BOAT-2", "Boat 2", ResourceType.BOAT, "Sector D", false, "req-1")
        );

        Optional<ResourceRecommendation> rec = service.recommend(request, resources);
        assertTrue(rec.isPresent());
        assertEquals("BOAT-1", rec.get().resource().id());
        assertTrue(rec.get().reason().contains("no available resource is in Sector D"));

        assertTrue(service.recommend(request, List.of(resources.get(1))).isEmpty());
    }

    private RescueRequest request(String area, NeedType need) {
        return new RescueRequest(UUID.randomUUID(), "Main Street", area, 4, need,
                need == NeedType.MEDICAL, false, false, "", RequestStatus.PENDING,
                Instant.parse("2026-01-01T00:00:00Z"), null);
    }
}
