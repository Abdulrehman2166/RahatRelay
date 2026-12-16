package com.rahatrelay.adt;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class RoadGraphTest {
    @Test
    void findsShortestPath() {
        RoadGraph g = new RoadGraph();
        g.addUndirectedEdge("A", "B", 5);
        g.addUndirectedEdge("B", "C", 5);
        g.addUndirectedEdge("A", "C", 20);
        RoadGraph.PathResult r = g.shortestPath("A", "C");
        assertTrue(r.found());
        assertEquals(10.0, r.distance);
        assertEquals(java.util.List.of("A","B","C"), r.nodes);
    }

    @Test
    void returnsEmptyWhenUnreachable() {
        RoadGraph g = new RoadGraph();
        g.addNode("A"); g.addNode("Z");
        RoadGraph.PathResult r = g.shortestPath("A", "Z");
        assertFalse(r.found());
    }
}
