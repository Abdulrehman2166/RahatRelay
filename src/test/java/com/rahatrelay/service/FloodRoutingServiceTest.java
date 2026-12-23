package com.rahatrelay.service;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class FloodRoutingServiceTest {

    private final FloodRoutingService routing = new FloodRoutingService();

    @Test
    void computesFastestDirectPathWhenDry() {
        FloodRoutingService.RoutePlan plan = routing.shortestRoute("Sector A", "Sector D", 0);
        assertTrue(plan.routeAvailable());
        assertEquals(List.of("Sector A", "Sector B", "Sector D"), plan.path());
        assertEquals(6.0, plan.distance());
        assertTrue(plan.blockedRoads().isEmpty());
    }

    @Test
    void blocksFloodedRoadsAndComputesAlternateSafeDetours() {
        FloodRoutingService.RoutePlan level1 = routing.shortestRoute("Sector A", "Sector D", 1);
        assertTrue(level1.routeAvailable());
        assertEquals(List.of("Sector A", "Sector C", "Sector D"), level1.path());
        assertEquals(11.0, level1.distance());
        assertEquals(1, level1.blockedRoads().size());

        FloodRoutingService.RoutePlan level2 = routing.shortestRoute("Sector B", "Sector A", 2);
        assertTrue(level2.routeAvailable());
        assertEquals(List.of("Sector B", "Sector C", "Sector A"), level2.path());
        assertEquals(9.0, level2.distance());
        assertEquals(2, level2.blockedRoads().size());
    }

    @Test
    void reportsRouteUnavailableWhenFloodIsolatesSector() {
        FloodRoutingService.RoutePlan level3 = routing.shortestRoute("Sector A", "Sector D", 3);
        assertFalse(level3.routeAvailable());
        assertTrue(level3.path().isEmpty());
        assertNull(level3.distance());
        assertEquals(4, level3.blockedRoads().size());
    }
}
