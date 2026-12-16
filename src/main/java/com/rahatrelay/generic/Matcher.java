package com.rahatrelay.generic;

/** Small generic predicate used for filtering/selection. */
@FunctionalInterface
public interface Matcher<T> {
    boolean matches(T value);

    default Matcher<T> and(Matcher<T> other) {
        return v -> this.matches(v) && other.matches(v);
    }
}
