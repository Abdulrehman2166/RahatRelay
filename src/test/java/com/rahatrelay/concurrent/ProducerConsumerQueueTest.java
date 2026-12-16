package com.rahatrelay.concurrent;

import org.junit.jupiter.api.Test;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import static org.junit.jupiter.api.Assertions.*;

class ProducerConsumerQueueTest {
    @Test
    void producerBlocksWhenFullAndConsumerUnblocks() throws Exception {
        ProducerConsumerQueue<Integer> q = new ProducerConsumerQueue<>(1);
        q.put(1); // fills queue

        CountDownLatch producerDone = new CountDownLatch(1);
        Thread producer = new Thread(() -> {
            try {
                q.put(2); // should block until consumer takes
                producerDone.countDown();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        producer.start();

        // producer should still be blocked
        assertFalse(producerDone.await(200, TimeUnit.MILLISECONDS));
        assertEquals(1, q.take()); // frees space

        assertTrue(producerDone.await(1, TimeUnit.SECONDS));
        assertEquals(2, q.take());
    }

    @Test
    void multiProducerConsumerDoesNotLoseItems() throws Exception {
        ProducerConsumerQueue<Integer> q = new ProducerConsumerQueue<>(5);
        int total = 100;
        CountDownLatch done = new CountDownLatch(2);
        List<Integer> consumed = Collections.synchronizedList(new ArrayList<>());

        Thread p = new Thread(() -> {
            try {
                for (int i = 0; i < total; i++) q.put(i);
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            finally { done.countDown(); }
        });

        Thread c = new Thread(() -> {
            try {
                for (int i = 0; i < total; i++) consumed.add(q.take());
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            finally { done.countDown(); }
        });

        p.start(); c.start();
        assertTrue(done.await(5, TimeUnit.SECONDS));
        assertEquals(total, consumed.size());
    }
}
