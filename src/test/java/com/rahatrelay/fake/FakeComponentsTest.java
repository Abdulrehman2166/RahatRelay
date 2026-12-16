package com.rahatrelay.fake;

import org.junit.jupiter.api.Test;
import java.time.Instant;
import static org.junit.jupiter.api.Assertions.*;

class FakeComponentsTest {
    @Test
    void fakeClockAdvances() {
        FakeClock clock = new FakeClock(Instant.parse("2026-01-01T00:00:00Z"));
        clock.advanceMinutes(30);
        assertEquals(Instant.parse("2026-01-01T00:30:00Z"), clock.now());
    }

    @Test
    void fakeNetworkToggles() {
        FakeNetwork net = new FakeNetwork(true);
        assertTrue(net.isOnline());
        net.setOnline(false);
        assertFalse(net.isOnline());
    }

    @Test
    void fakeSmsRecords() {
        FakeSmsGateway sms = new FakeSmsGateway();
        sms.send("123", "hello");
        assertEquals(1, sms.messages().size());
        assertEquals("hello", sms.messages().get(0).message);
    }
}
