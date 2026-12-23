package com.rahatrelay.service;

import com.rahatrelay.adt.RoadGraph;

import java.util.*;

/**
 * Flood-aware shortest-path router backed by the hand-written {@link RoadGraph} Dijkstra implementation.
 * As {@code floodLevel} increases (0=CALM .. 3=EMERGENCY), low-lying road edges become impassable
 * so coordinators automatically see alternate detours or cut-off alerts.
 */
public class FloodRoutingService {

    public static final List<String> SECTORS = List.of("Sector A", "Sector B", "Sector C", "Sector D");

    public record RoadSegment(
            String id,
            String from,
            String to,
            String name,
            double weight,
            int blockedAtFloodLevel,
            boolean blocked
    ) {}

    public record RoutePlan(
            String from,
            String to,
            int floodLevel,
            boolean routeAvailable,
            List<String> path,
            Double distance,
            List<RoadSegment> blockedRoads,
            List<RoadSegment> roads
    ) {}

    private record EdgeDef(String id, String from, String to, String name, double weight, int blockedAtFloodLevel) {}

    private static final List<EdgeDef> NETWORK = List.of(
            new EdgeDef("R-AB", "Sector A", "Sector B", "Canal Causeway", 3.0, 2),
            new EdgeDef("R-AC", "Sector A", "Sector C", "West Link Road", 5.0, 3),
            new EdgeDef("R-BC", "Sector B", "Sector C", "Highland Bypass Bridge", 4.0, 99),
            new EdgeDef("R-BD", "Sector B", "Sector D", "Riverbank Road", 3.0, 1),
            new EdgeDef("R-CD", "Sector C", "Sector D", "East Pumping Causeway", 6.0, 3)
    );

    public RoutePlan shortestRoute(String rawFrom, String rawTo, int rawFloodLevel) {
        String from = normalizeSector(rawFrom);
        String to = normalizeSector(rawTo);
        int floodLevel = Math.max(0, Math.min(3, rawFloodLevel));

        RoadGraph graph = new RoadGraph();
        for (String sector : SECTORS) {
            graph.addNode(sector);
        }

        List<RoadSegment> roads = new ArrayList<>();
        List<RoadSegment> blocked = new ArrayList<>();
        for (EdgeDef def : NETWORK) {
            boolean isBlocked = floodLevel >= def.blockedAtFloodLevel();
            RoadSegment segment = new RoadSegment(
                    def.id(), def.from(), def.to(), def.name(), def.weight(), def.blockedAtFloodLevel(), isBlocked
            );
            roads.add(segment);
            if (isBlocked) {
                blocked.add(segment);
            } else {
                graph.addUndirectedEdge(def.from(), def.to(), def.weight());
            }
        }

        RoadGraph.PathResult result = graph.shortestPath(from, to);
        boolean available = result.found() && Double.isFinite(result.distance);
        return new RoutePlan(
                from,
                to,
                floodLevel,
                available,
                available ? result.nodes : List.of(),
                available ? result.distance : null,
                blocked,
                roads
        );
    }

    public static String normalizeSector(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new IllegalArgumentException("Sector is required (Sector A, Sector B, Sector C, or Sector D).");
        }
        String trimmed = raw.trim().toUpperCase(Locale.ROOT)
                .replace('_', ' ')
                .replace('-', ' ');
        if (trimmed.equals("A") || trimmed.equals("SECTOR A")) return "Sector A";
        if (trimmed.equals("B") || trimmed.equals("SECTOR B")) return "Sector B";
        if (trimmed.equals("C") || trimmed.equals("SECTOR C")) return "Sector C";
        if (trimmed.equals("D") || trimmed.equals("SECTOR D")) return "Sector D";
        throw new IllegalArgumentException("Unsupported sector '" + raw.trim() + "'. Choose Sector A, Sector B, Sector C, or Sector D.");
    }
}
