package com.rahatrelay.service;

import com.rahatrelay.exception.DuplicateRequestException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.*;
import com.rahatrelay.repository.SqliteRequestRepository;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public class RequestService {
    private final SqliteRequestRepository repo;
    private final Clock clock;
    private final NetworkStatus network;
    private final AuditService audit;
    private final EventBus<String> events;

    public RequestService(SqliteRequestRepository repo, Clock clock, NetworkStatus network,
                          AuditService audit, EventBus<String> events) {
        this.repo = repo;
        this.clock = clock;
        this.network = network;
        this.audit = audit;
        this.events = events;
    }

    public RescueRequest submit(String location, String area, int householdSize, NeedType need,
                                boolean medical, boolean children, boolean elderly, String notes,
                                UUID clientRequestId) {
        validate(location, area, householdSize);
        UUID id = clientRequestId != null ? clientRequestId : UUID.randomUUID();
        if (repo.exists(id.toString())) {
            throw new DuplicateRequestException("Duplicate request id: " + id);
        }
        RequestStatus status = network.isOnline() ? RequestStatus.PENDING : RequestStatus.QUEUED_OFFLINE;
        RescueRequest r = new RescueRequest(id, location.trim(), area.trim(), householdSize, need,
                medical, children, elderly, notes == null ? "" : notes.trim(), status, clock.now(), null);
        repo.save(r);
        audit.record("resident", "REQUEST_SUBMITTED", "Request " + id + " status=" + status);
        events.publish("request.saved:" + id);
        return r;
    }

    public List<RescueRequest> listAll() { return repo.findAll(); }

    public void markSynced(String id) {
        RescueRequest r = repo.findById(id).orElseThrow(() -> new ValidationException("Request not found"));
        if (r.status() == RequestStatus.QUEUED_OFFLINE) {
            repo.save(r.withStatus(RequestStatus.PENDING, null));
            audit.record("system", "REQUEST_SYNCED", "Request " + id + " synced");
            events.publish("request.synced:" + id);
        }
    }

    private void validate(String location, String area, int householdSize) {
        if (location == null || location.trim().length() < 3) throw new ValidationException("Location is required");
        if (area == null || area.isBlank()) throw new ValidationException("Area is required");
        if (householdSize < 1 || householdSize > 30) throw new ValidationException("Household size must be 1-30");
    }
}
