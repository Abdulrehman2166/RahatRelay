package com.rahatrelay.concurrent;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Demonstrates deadlock (two locks, opposite order) and a fixed version (same order).
 */
public class DeadlockSimulator {

    public static boolean runDeadlockDemo(long waitMillis) throws InterruptedException {
        ReentrantLock lockA = new ReentrantLock();
        ReentrantLock lockB = new ReentrantLock();
        CountDownLatch bothStarted = new CountDownLatch(2);
        CountDownLatch done = new CountDownLatch(2);

        Thread t1 = new Thread(() -> {
            lockA.lock();
            try {
                bothStarted.countDown();
                sleepQuiet(50);
                lockB.lock(); // opposite order
                try { /* never reached in deadlock */ } finally { lockB.unlock(); }
            } finally { lockA.unlock(); done.countDown(); }
        }, "deadlock-t1");

        Thread t2 = new Thread(() -> {
            lockB.lock();
            try {
                bothStarted.countDown();
                sleepQuiet(50);
                lockA.lock(); // opposite order
                try { /* never reached in deadlock */ } finally { lockA.unlock(); }
            } finally { lockB.unlock(); done.countDown(); }
        }, "deadlock-t2");

        t1.start(); t2.start();
        boolean finished = done.await(waitMillis, TimeUnit.MILLISECONDS);
        // cleanup: interrupt (threads are stuck on lock() so interrupt won't break it; but demo is bounded by timeout)
        t1.interrupt(); t2.interrupt();
        return !finished; // true means deadlock observed (did not finish)
    }

    public static boolean runFixedDemo(long waitMillis) throws InterruptedException {
        ReentrantLock lockA = new ReentrantLock();
        ReentrantLock lockB = new ReentrantLock();
        CountDownLatch done = new CountDownLatch(2);
        Runnable task = () -> {
            lockA.lock();
            try {
                sleepQuiet(20);
                lockB.lock();
                try { sleepQuiet(10); } finally { lockB.unlock(); }
            } finally { lockA.unlock(); done.countDown(); }
        };
        Thread t1 = new Thread(task, "fixed-t1");
        Thread t2 = new Thread(task, "fixed-t2");
        t1.start(); t2.start();
        return done.await(waitMillis, TimeUnit.MILLISECONDS);
    }

    private static void sleepQuiet(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }
}
