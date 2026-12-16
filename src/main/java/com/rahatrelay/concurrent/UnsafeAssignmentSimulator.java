package com.rahatrelay.concurrent;

import java.util.concurrent.CountDownLatch;

/** Intentionally unsafe assignment to demonstrate a race (DO NOT use in real service). */
public class UnsafeAssignmentSimulator {
    private boolean assigned = false;
    private String assignedTo = null;

    // NOT synchronized on purpose: two threads can both see assigned==false.
    public boolean unsafeAssign(String who) {
        if (!assigned) {
            sleepQuiet(30); // widen race window
            assigned = true;
            assignedTo = who;
            return true;
        }
        return false;
    }

    public boolean isAssigned() { return assigned; }
    public String getAssignedTo() { return assignedTo; }

    public static int runRace() throws InterruptedException {
        UnsafeAssignmentSimulator sim = new UnsafeAssignmentSimulator();
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(2);
        int[] wins = {0};
        Runnable r = () -> {
            try { start.await(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            if (sim.unsafeAssign(Thread.currentThread().getName())) {
                synchronized (wins) { wins[0]++; }
            }
            done.countDown();
        };
        Thread t1 = new Thread(r, "racer-1");
        Thread t2 = new Thread(r, "racer-2");
        t1.start(); t2.start();
        start.countDown();
        done.await();
        return wins[0]; // can be 2 (bad) because of race
    }

    private static void sleepQuiet(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }
}
