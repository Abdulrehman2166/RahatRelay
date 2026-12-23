package com.rahatrelay.service;

import java.util.List;

/** Explainable triage result persisted with each request. */
public record TriageResult(int score, List<String> breakdown) {
    public TriageResult {
        if (score < 0 || score > 100) throw new IllegalArgumentException("score must be 0-100");
        breakdown = List.copyOf(breakdown);
    }
}
