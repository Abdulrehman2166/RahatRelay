package com.rahatrelay.adt;

import java.util.*;

/**
 * Hand-written weighted graph with Dijkstra shortest path.
 * Nodes are location names (strings), edges are roads with distance weights.
 */
public class RoadGraph {

    public static final class Edge {
        public final String to;
        public final double weight;
        public Edge(String to, double weight) {
            this.to = to;
            this.weight = weight;
        }
    }

    public static final class PathResult {
        public final List<String> nodes;
        public final double distance;
        public PathResult(List<String> nodes, double distance) {
            this.nodes = nodes;
            this.distance = distance;
        }
        public boolean found() { return !nodes.isEmpty(); }
    }

    private final Map<String, List<Edge>> adj = new HashMap<>();

    public void addNode(String name) {
        if (name == null || name.isBlank()) throw new IllegalArgumentException("node name required");
        adj.computeIfAbsent(name, k -> new ArrayList<>());
    }

    public void addUndirectedEdge(String a, String b, double weight) {
        if (weight < 0) throw new IllegalArgumentException("weight must be >= 0");
        addNode(a);
        addNode(b);
        adj.get(a).add(new Edge(b, weight));
        adj.get(b).add(new Edge(a, weight));
    }

    public Set<String> nodes() {
        return Collections.unmodifiableSet(adj.keySet());
    }

    public List<Edge> edgesFrom(String node) {
        return adj.getOrDefault(node, Collections.emptyList());
    }

    /** Dijkstra shortest path. Returns empty path when unreachable. */
    public PathResult shortestPath(String start, String goal) {
        if (!adj.containsKey(start) || !adj.containsKey(goal)) {
            return new PathResult(Collections.emptyList(), Double.POSITIVE_INFINITY);
        }
        Map<String, Double> dist = new HashMap<>();
        Map<String, String> prev = new HashMap<>();
        for (String n : adj.keySet()) dist.put(n, Double.POSITIVE_INFINITY);
        dist.put(start, 0.0);

        // Simple priority queue by distance (hand-written ADT used by algorithm choice? we'll use a small loop for clarity)
        // To keep Dijkstra clear and hand-written, use a min-heap of [distance,node] entries.
        MinHeapPriorityQueue<NodeDist> pq = new MinHeapPriorityQueue<>(Comparator.comparingDouble(nd -> nd.dist));
        pq.add(new NodeDist(start, 0.0));

        while (!pq.isEmpty()) {
            NodeDist cur = pq.poll();
            if (cur.dist > dist.getOrDefault(cur.node, Double.POSITIVE_INFINITY)) continue; // stale entry
            if (cur.node.equals(goal)) break;
            for (Edge e : adj.getOrDefault(cur.node, Collections.emptyList())) {
                double nd = cur.dist + e.weight;
                if (nd < dist.getOrDefault(e.to, Double.POSITIVE_INFINITY)) {
                    dist.put(e.to, nd);
                    prev.put(e.to, cur.node);
                    pq.add(new NodeDist(e.to, nd));
                }
            }
        }

        if (!start.equals(goal) && !prev.containsKey(goal)) {
            return new PathResult(Collections.emptyList(), Double.POSITIVE_INFINITY);
        }
        List<String> path = new ArrayList<>();
        String cur = goal;
        path.add(cur);
        while (!cur.equals(start)) {
            cur = prev.get(cur);
            if (cur == null) return new PathResult(Collections.emptyList(), Double.POSITIVE_INFINITY);
            path.add(cur);
        }
        Collections.reverse(path);
        return new PathResult(path, dist.get(goal));
    }

    private static final class NodeDist {
        final String node;
        final double dist;
        NodeDist(String node, double dist) { this.node = node; this.dist = dist; }
    }
}
