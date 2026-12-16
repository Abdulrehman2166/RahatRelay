package com.rahatrelay.generic;

import java.util.List;
import java.util.Optional;

/** Generic repository contract. T is the stored type. */
public interface Repository<T> {
    void save(T item);
    Optional<T> findById(String id);
    List<T> findAll();
}
