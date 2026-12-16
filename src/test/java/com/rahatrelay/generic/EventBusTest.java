package com.rahatrelay.generic;

import org.junit.jupiter.api.Test;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;

class EventBusTest {
    @Test
    void publishesToListeners() {
        EventBus<String> bus = new EventBus<>();
        AtomicInteger count = new AtomicInteger();
        bus.subscribe(s -> count.incrementAndGet());
        bus.subscribe(s -> count.incrementAndGet());
        bus.publish("hi");
        assertEquals(2, count.get());
    }
}
