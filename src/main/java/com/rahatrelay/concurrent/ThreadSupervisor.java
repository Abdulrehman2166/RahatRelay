package com.rahatrelay.concurrent;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Tracks worker threads and can stop/interrupt them. */
public class ThreadSupervisor {
    private final List<Thread> threads = new ArrayList<>();

    public synchronized Thread start(String name, Runnable task) {
        Thread t = new Thread(task, name);
        t.setDaemon(true);
        threads.add(t);
        t.start();
        return t;
    }

    public synchronized void interruptAll() {
        for (Thread t : threads) t.interrupt();
    }

    public synchronized List<Thread> snapshot() {
        return Collections.unmodifiableList(new ArrayList<>(threads));
    }
}
