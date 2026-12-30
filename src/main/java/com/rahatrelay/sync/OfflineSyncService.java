package com.rahatrelay.sync;

import com.rahatrelay.adt.LinkedQueue;
import com.rahatrelay.model.RescueRequest;
import com.rahatrelay.repository.SqliteRequestRepository;
import com.rahatrelay.service.AuditService;
import com.rahatrelay.service.NetworkStatus;

/**
 * Stores requests locally when offline and syncs when online.
 * Uses UUID ids for idempotency (duplicate IDs are rejected by DB/service).
 */
public class OfflineSyncService {
    private final LinkedQueue<RescueRequest> outbox = new LinkedQueue<>();
    private final SqliteRequestRepository repo;
    private final NetworkStatus network;
    private final AuditService audit;

    public OfflineSyncService(SqliteRequestRepository repo, NetworkStatus network, AuditService audit) {
        this.repo = repo;
        this.network = network;
        this.audit = audit;
    }

    public synchronized void enqueue(RescueRequest request) {
        outbox.enqueue(request);
    }

    public synchronized int pendingCount() {
        return outbox.size();
    }

    /** Push queued requests when online. Returns number synced. */
    public synchronized int syncPending() {
        if (!network.isOnline()) return 0;
        int synced = 0;
        // drain current queue
        LinkedQueue<RescueRequest> remaining = new LinkedQueue<>();
        while (!outbox.isEmpty()) {
            RescueRequest r = outbox.dequeue();
            boolean inserted;
            try {
                inserted = repo.insertIfAbsent(r);
            } catch (Exception e) {
                // keep for retry only when the insert itself failed
                remaining.enqueue(r);
                continue;
            }
            if (inserted) {
                audit.record("system", "SYNCED_REQUEST", r.id().toString());
                synced++;
            } else {
                // idempotent: already stored (duplicate UUID)
                audit.record("system", "SYNC_DUPLICATE_IGNORED", r.id().toString());
            }
        }
        // put back remaining
        while (!remaining.isEmpty()) outbox.enqueue(remaining.dequeue());
        return synced;
    }
}
