package com.rahatrelay.model;

/** Result of verifying every persisted audit entry in chain order. */
public record AuditVerification(boolean valid, long totalRecords, String brokenAtId, String message) {
}
