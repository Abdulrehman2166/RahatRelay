package com.rahatrelay.adt;

import java.util.NoSuchElementException;

/**
 * Hand-written FIFO queue using singly linked nodes.
 */
public class LinkedQueue<T> {
    private static final class Node<T> {
        final T value;
        Node<T> next;
        Node(T value) { this.value = value; }
    }

    private Node<T> head; // remove from head
    private Node<T> tail; // add to tail
    private int size;

    public void enqueue(T value) {
        if (value == null) throw new IllegalArgumentException("value cannot be null");
        Node<T> node = new Node<>(value);
        if (tail == null) {
            head = tail = node;
        } else {
            tail.next = node;
            tail = node;
        }
        size++;
    }

    public T dequeue() {
        if (head == null) throw new NoSuchElementException("queue is empty");
        T value = head.value;
        head = head.next;
        if (head == null) tail = null;
        size--;
        return value;
    }

    public T peek() {
        if (head == null) return null;
        return head.value;
    }

    public int size() { return size; }
    public boolean isEmpty() { return size == 0; }

    public void clear() {
        head = tail = null;
        size = 0;
    }
}
