package com.rahatrelay.generic;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/** Tiny generic pub/sub bus. Listeners are copied before notify to avoid modification issues. */
public class EventBus<E> {
    private final List<Consumer<E>> listeners = new ArrayList<>();

    public synchronized void subscribe(Consumer<E> listener) {
        listeners.add(listener);
    }

    public void publish(E event) {
        List<Consumer<E>> snapshot;
        synchronized (this) {
            snapshot = new ArrayList<>(listeners);
        }
        for (Consumer<E> l : snapshot) {
            l.accept(event);
        }
    }

    public synchronized int listenerCount() {
        return listeners.size();
    }
}
