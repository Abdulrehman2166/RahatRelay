package com.rahatrelay.adt;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LinkedQueueTest {
    @Test
    void fifoOrder() {
        LinkedQueue<String> q = new LinkedQueue<>();
        q.enqueue("a"); q.enqueue("b"); q.enqueue("c");
        assertEquals("a", q.dequeue());
        assertEquals("b", q.dequeue());
        assertEquals("c", q.dequeue());
        assertTrue(q.isEmpty());
    }

    @Test
    void peekDoesNotRemove() {
        LinkedQueue<Integer> q = new LinkedQueue<>();
        q.enqueue(10);
        assertEquals(10, q.peek());
        assertEquals(1, q.size());
    }
}
