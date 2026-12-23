package com.rahatrelay.service;

import com.rahatrelay.fake.FakeClock;
import com.rahatrelay.fake.FakeSmsGateway;
import com.rahatrelay.model.OtpPurpose;
import com.rahatrelay.repository.Database;
import com.rahatrelay.repository.SqliteOtpChallengeRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;

import static org.junit.jupiter.api.Assertions.*;

class OtpServiceTest {
    @TempDir
    Path tempDir;

    @Test
    void issuesShortLivedCodeAndConsumesItExactlyOnce() {
        Database db = new Database(tempDir.resolve("otp.db").toString());
        db.init();
        FakeClock clock = new FakeClock(Instant.parse("2026-12-17T00:00:00Z"));
        FakeSmsGateway sms = new FakeSmsGateway();
        OtpService service = new OtpService(
                new SqliteOtpChallengeRepository(db), sms, clock, new PasswordHasher());

        OtpService.IssuedCode issued = service.issue("+923001234567", OtpPurpose.REGISTRATION);

        assertEquals(1, sms.messages().size());
        assertTrue(service.verify(issued.challengeId(), issued.demoCode(), "+923001234567",
                OtpPurpose.REGISTRATION));
        assertFalse(service.verify(issued.challengeId(), issued.demoCode(), "+923001234567",
                OtpPurpose.REGISTRATION));
    }

    @Test
    void enforcesResendCooldownExpiryAndAttemptLimit() {
        Database db = new Database(tempDir.resolve("otp-limits.db").toString());
        db.init();
        FakeClock clock = new FakeClock(Instant.parse("2026-12-17T00:00:00Z"));
        OtpService service = new OtpService(
                new SqliteOtpChallengeRepository(db), new FakeSmsGateway(), clock, new PasswordHasher());
        OtpService.IssuedCode issued = service.issue("+923001234567", OtpPurpose.INVITATION);
        String wrongCode = "000000".equals(issued.demoCode()) ? "000001" : "000000";

        assertThrows(IllegalStateException.class, () -> service.issue("+923001234567", OtpPurpose.INVITATION));
        for (int attempt = 0; attempt < 5; attempt++) {
            assertFalse(service.verify(issued.challengeId(), wrongCode, "+923001234567", OtpPurpose.INVITATION));
        }
        assertFalse(service.verify(issued.challengeId(), issued.demoCode(), "+923001234567", OtpPurpose.INVITATION));
        clock.advanceMinutes(6);
        OtpService.IssuedCode expired = service.issue("+923001234567", OtpPurpose.INVITATION);
        clock.advanceMinutes(6);
        assertFalse(service.verify(expired.challengeId(), expired.demoCode(), "+923001234567",
                OtpPurpose.INVITATION));
    }

    @Test
    void challengeCannotBeUsedForAnotherPhoneOrPurpose() {
        Database db = new Database(tempDir.resolve("otp-binding.db").toString());
        db.init();
        FakeClock clock = new FakeClock(Instant.parse("2026-12-17T00:00:00Z"));
        OtpService service = new OtpService(
                new SqliteOtpChallengeRepository(db), new FakeSmsGateway(), clock, new PasswordHasher());
        OtpService.IssuedCode issued = service.issue("+923001234567", OtpPurpose.INVITATION);

        assertFalse(service.verify(issued.challengeId(), issued.demoCode(), "+923009876543", OtpPurpose.INVITATION));
        assertFalse(service.verify(issued.challengeId(), issued.demoCode(), "+923001234567", OtpPurpose.REGISTRATION));
        assertTrue(service.verify(issued.challengeId(), issued.demoCode(), "+923001234567", OtpPurpose.INVITATION));
    }
}
