package com.rahatrelay.concurrent;

import com.rahatrelay.adt.LinkedQueue;

/**
 * Hand-written bounded blocking queue using synchronized/wait/notifyAll.
 * Producer waits when full; consumer waits when empty.
 */
public class ProducerConsumerQueue<T> {
    private final LinkedQueue<T> queue = new LinkedQueue<>();
    private final int capacity;
    private boolean closed = false;

    public ProducerConsumerQueue(int capacity) {
        if (capacity <= 0) throw new IllegalArgumentException("capacity must be > 0");
        this.capacity = capacity;
    }

    public synchronized void put(T value) throws InterruptedException {
        while (queue.size() >= capacity && !closed) {
            wait();
        }
        if (closed) throw new IllegalStateException("queue is closed");
        queue.enqueue(value);
        notifyAll(); // wake consumers (and producers)
    }

    public synchronized T take() throws InterruptedException {
        while (queue.isEmpty() && !closed) {
            wait();
        }
        if (queue.isEmpty() && closed) return null; // poison/closed signal
        T value = queue.dequeue();
        notifyAll(); // wake producers (and consumers)
        return value;
    }

    public synchronized void close() {
        closed = true;
        notifyAll();
    }

    public synchronized int size() { return queue.size(); }
    public synchronized boolean isClosed() { return closed; }
}
