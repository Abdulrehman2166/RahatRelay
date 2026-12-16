package com.rahatrelay.adt;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.NoSuchElementException;

/**
 * Hand-written min-heap priority queue.
 * Smallest element (by comparator) comes out first.
 */
public class MinHeapPriorityQueue<T> {
    private final List<T> heap = new ArrayList<>();
    private final Comparator<T> comparator;

    public MinHeapPriorityQueue(Comparator<T> comparator) {
        this.comparator = comparator;
    }

    public void add(T value) {
        if (value == null) throw new IllegalArgumentException("value cannot be null");
        heap.add(value);
        siftUp(heap.size() - 1);
    }

    public T peek() {
        if (heap.isEmpty()) return null;
        return heap.get(0);
    }

    public T poll() {
        if (heap.isEmpty()) throw new NoSuchElementException("heap is empty");
        T root = heap.get(0);
        T last = heap.remove(heap.size() - 1);
        if (!heap.isEmpty()) {
            heap.set(0, last);
            siftDown(0);
        }
        return root;
    }

    public int size() { return heap.size(); }
    public boolean isEmpty() { return heap.isEmpty(); }

    public List<T> toSortedList() {
        // copy-then-poll so original heap is not changed
        MinHeapPriorityQueue<T> copy = new MinHeapPriorityQueue<>(comparator);
        copy.heap.addAll(this.heap);
        List<T> out = new ArrayList<>();
        while (!copy.isEmpty()) out.add(copy.poll());
        return out;
    }

    private void siftUp(int index) {
        while (index > 0) {
            int parent = (index - 1) / 2;
            if (comparator.compare(heap.get(index), heap.get(parent)) >= 0) break;
            swap(index, parent);
            index = parent;
        }
    }

    private void siftDown(int index) {
        int size = heap.size();
        while (true) {
            int left = index * 2 + 1;
            int right = left + 1;
            int smallest = index;
            if (left < size && comparator.compare(heap.get(left), heap.get(smallest)) < 0) smallest = left;
            if (right < size && comparator.compare(heap.get(right), heap.get(smallest)) < 0) smallest = right;
            if (smallest == index) break;
            swap(index, smallest);
            index = smallest;
        }
    }

    private void swap(int i, int j) {
        T tmp = heap.get(i);
        heap.set(i, heap.get(j));
        heap.set(j, tmp);
    }
}
