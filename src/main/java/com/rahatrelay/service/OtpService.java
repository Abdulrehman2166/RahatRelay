package com.rahatrelay.service;

import com.rahatrelay.model.OtpPurpose;
import com.rahatrelay.repository.OtpChallenge;
import com.rahatrelay.repository.SqliteOtpChallengeRepository;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.UUID;
import java.security.SecureRandom;

public class OtpService {
    private static final Duration CODE_LIFETIME = Duration.ofMinutes(5);
    private static final Duration RESEND_COOLDOWN = Duration.ofSeconds(60);
    private final SqliteOtpChallengeRepository challenges;
    private final SmsGateway smsGateway;
    private final Clock clock;
    private final PasswordHasher hasher;
    private final SecureRandom random = new SecureRandom();

    public OtpService(SqliteOtpChallengeRepository challenges, SmsGateway smsGateway,
                      Clock clock, PasswordHasher hasher) {
        this.challenges = challenges;
        this.smsGateway = smsGateway;
        this.clock = clock;
        this.hasher = hasher;
    }

    public synchronized IssuedCode issue(String rawPhone, OtpPurpose purpose) {
        String phone = normalizePhone(rawPhone);
        Instant now = clock.now();
        challenges.latest(phone, purpose).ifPresent(previous -> {
            if (previous.resendAfter().isAfter(now)) {
                throw new IllegalStateException("Please wait before requesting another code.");
            }
        });

        String id = UUID.randomUUID().toString();
        String code = String.format(Locale.ROOT, "%06d", random.nextInt(1_000_000));
        OtpChallenge challenge = new OtpChallenge(
                id,
                phone,
                hasher.hashBase64(code, saltFor(id)),
                purpose,
                now,
                now.plus(CODE_LIFETIME),
                now.plus(RESEND_COOLDOWN),
                0,
                null
        );
        challenges.save(challenge);
        try {
            smsGateway.send(phone, "RahatRelay verification code: " + code);
        } catch (RuntimeException e) {
            challenges.consumeIfAvailable(id, now);
            throw e;
        }
        return new IssuedCode(id, challenge.expiresAt(), code);
    }

    public boolean verify(String challengeId, String code) {
        return verify(challengeId, code, null, null);
    }

    public boolean verify(String challengeId, String code, String expectedPhone, OtpPurpose expectedPurpose) {
        if (challengeId == null || code == null || !code.matches("[0-9]{6}")) return false;
        Instant now = clock.now();
        OtpChallenge challenge = challenges.find(challengeId).orElse(null);
        if (challenge == null) return false;
        if (expectedPhone != null && !challenge.phone().equals(normalizePhone(expectedPhone))) return false;
        if (expectedPurpose != null && challenge.purpose() != expectedPurpose) return false;
        if (!challenges.recordAttemptIfAvailable(challengeId, now)) return false;
        challenge = challenges.find(challengeId).orElse(null);
        if (challenge == null || !hasher.matches(code, saltFor(challengeId), challenge.codeHash())) return false;
        return challenges.consumeIfAvailable(challengeId, now);
    }

    private String normalizePhone(String phone) {
        if (phone == null) throw new IllegalArgumentException("Phone number is required.");
        String normalized = phone.replaceAll("[\\s()-]", "");
        if (!normalized.matches("\\+?[1-9][0-9]{6,14}")) {
            throw new IllegalArgumentException("Enter a valid phone number with country code.");
        }
        return normalized;
    }

    private String saltFor(String challengeId) {
        return Base64.getEncoder().encodeToString(challengeId.getBytes(StandardCharsets.UTF_8));
    }

    public record IssuedCode(String challengeId, Instant expiresAt, String demoCode) {
    }
}
