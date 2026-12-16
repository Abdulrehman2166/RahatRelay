package com.rahatrelay.adt;

import org.junit.jupiter.api.Test;
import java.util.Comparator;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class MinHeapPriorityQueueTest {
    @Test
    void pollsSmallestFirst() {
        MinHeapPriorityQueue<Integer> q = new MinHeapPriorityQueue<Integer>(Comparator.naturalOrder());
        q.add(5); q.add(1); q.add(3);
        assertEquals(1, q.poll());
        assertEquals(3, q.poll());
        assertEquals(5, q.poll());
        assertTrue(q.isEmpty());
    }

    @Test
    void toSortedListDoesNotChangeOriginal() {
        MinHeapPriorityQueue<Integer> q = new MinHeapPriorityQueue<Integer>(Comparator.naturalOrder());
        q.add(3); q.add(2); q.add(1);
        assertEquals(List.of(1,2,3), q.toSortedList());
        assertEquals(3, q.size());
        assertEquals(1, q.peek());
    }
}
