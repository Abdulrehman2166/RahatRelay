package com.rahatrelay.service;

import com.rahatrelay.model.AuditEvent;
import com.rahatrelay.repository.SqliteAuditRepository;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public class AuditService {
    private final SqliteAuditRepository repo;
    private final Clock clock;

    public AuditService(SqliteAuditRepository repo, Clock clock) {
        this.repo = repo;
        this.clock = clock;
    }

    public Clock clock() {
        return clock;
    }

    public void record(String actor, String action, String details) {
        repo.append(new AuditEvent(UUID.randomUUID(), clock.now(), actor, action, details));
    }

    public List<AuditEvent> all() {
        return repo.findAll();
    }
}
