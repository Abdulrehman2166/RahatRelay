package com.rahatrelay.fake;

import com.rahatrelay.service.Clock;
import java.time.Instant;
import java.time.Duration;

/** Test clock that can be moved forward manually. */
public class FakeClock implements Clock {
    private Instant now;

    public FakeClock(Instant start) {
        this.now = start;
    }

    @Override
    public Instant now() {
        return now;
    }

    public void advanceMinutes(long minutes) {
        now = now.plus(Duration.ofMinutes(minutes));
    }

    public void set(Instant instant) {
        now = instant;
    }
}
