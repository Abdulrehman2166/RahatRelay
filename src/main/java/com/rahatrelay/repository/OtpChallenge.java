package com.rahatrelay.repository;

import com.rahatrelay.model.OtpPurpose;

import java.time.Instant;

public record OtpChallenge(
        String id,
        String phone,
        String codeHash,
        OtpPurpose purpose,
        Instant createdAt,
        Instant expiresAt,
        Instant resendAfter,
        int attempts,
        Instant consumedAt
) {
}
