package com.rahatrelay.fake;

import com.rahatrelay.generic.Repository;
import java.util.*;
import java.util.function.Function;

/**
 * Generic in-memory repository for tests/fakes.
 * idExtractor tells the repo how to get the ID from an item.
 */
public class InMemoryRepository<T> implements Repository<T> {
    private final Map<String, T> store = new LinkedHashMap<>();
    private final Function<T, String> idExtractor;

    public InMemoryRepository(Function<T, String> idExtractor) {
        this.idExtractor = idExtractor;
    }

    @Override
    public synchronized void save(T item) {
        store.put(idExtractor.apply(item), item);
    }

    @Override
    public synchronized Optional<T> findById(String id) {
        return Optional.ofNullable(store.get(id));
    }

    @Override
    public synchronized List<T> findAll() {
        return new ArrayList<>(store.values());
    }

    public synchronized void clear() { store.clear(); }
}
