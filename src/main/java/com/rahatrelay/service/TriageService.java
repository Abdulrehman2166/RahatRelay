package com.rahatrelay.service;

import com.rahatrelay.model.RescueRequest;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Transparent 0-100 request scoring rules. */
public class TriageService {
    private static final int WAIT_SCORE_CAP = 20;

    public TriageResult score(RescueRequest request, Instant now) {
        int total = 0;
        List<String> breakdown = new ArrayList<>();

        if (request.medical() || request.need().name().equals("MEDICAL")) {
            total += 35;
            breakdown.add("Medical (+35)");
        }
        if (request.children() || request.elderly()) {
            total += 25;
            breakdown.add(request.children() && request.elderly()
                    ? "Children and elderly present (+25)"
                    : request.children() ? "Children present (+25)" : "Elderly present (+25)");
        }

        String notes = request.notes().toUpperCase(Locale.ROOT);
        boolean urgent = request.need().name().equals("RESCUE")
                || notes.contains("TRAPPED")
                || notes.contains("URGENT")
                || notes.contains("NEED_WATER")
                || notes.contains("WATER RISING");
        if (urgent) {
            total += 20;
            breakdown.add("Urgent / trapped need (+20)");
        }

        int householdPoints = Math.min(10, (request.householdSize() + 2) / 3);
        total += householdPoints;
        breakdown.add("Household size (" + request.householdSize() + ": +" + householdPoints + ")");

        long waitMinutes = Math.max(0, Duration.between(request.createdAt(), now).toMinutes());
        int waitPoints = (int) Math.min(WAIT_SCORE_CAP, waitMinutes);
        total += waitPoints;
        breakdown.add("Wait " + waitMinutes + "m (+" + waitPoints + ")");

        return new TriageResult(Math.min(100, total), breakdown);
    }
}
