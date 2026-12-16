package com.rahatrelay.concurrent;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class DeadlockSimulatorTest {
    @Test
    void fixedVersionFinishes() throws Exception {
        assertTrue(DeadlockSimulator.runFixedDemo(2000));
    }

    @Test
    void deadlockVersionDoesNotFinishInTime() throws Exception {
        // This demonstrates the deadlock: threads do not complete within timeout.
        assertTrue(DeadlockSimulator.runDeadlockDemo(300));
    }
}
