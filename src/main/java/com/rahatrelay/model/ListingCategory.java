package com.rahatrelay.model;

/** Daily-life home assistance categories served by the advisor and provider marketplace. */
public enum ListingCategory {
    ELECTRICAL,
    PLUMBING,
    SANITARY,
    APPLIANCE,
    CIVIL,
    CLEANING,
    GENERAL;

    public static ListingCategory from(String raw) {
        if (raw == null || raw.isBlank()) return GENERAL;
        String text = raw.trim().toUpperCase(java.util.Locale.ROOT);
        for (ListingCategory c : values()) {
            if (c.name().equals(text)) return c;
        }
        return GENERAL;
    }
}
