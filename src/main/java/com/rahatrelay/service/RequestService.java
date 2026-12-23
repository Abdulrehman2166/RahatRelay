package com.rahatrelay.service;

import com.rahatrelay.exception.DuplicateRequestException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.*;
import com.rahatrelay.repository.SqliteRequestRepository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public class RequestService {
    private final SqliteRequestRepository repo;
    private final Clock clock;
    private final NetworkStatus network;
    private final AuditService audit;
    private final EventBus<String> events;
    private final TriageService triage;

    public RequestService(SqliteRequestRepository repo, Clock clock, NetworkStatus network,
                          AuditService audit, EventBus<String> events) {
        this(repo, clock, network, audit, events, new TriageService());
    }

    public RequestService(SqliteRequestRepository repo, Clock clock, NetworkStatus network,
                          AuditService audit, EventBus<String> events, TriageService triage) {
        this.repo = repo;
        this.clock = clock;
        this.network = network;
        this.audit = audit;
        this.events = events;
        this.triage = triage;
    }

    public RescueRequest submit(String location, String area, int householdSize, NeedType need,
                                boolean medical, boolean children, boolean elderly, String notes,
                                UUID clientRequestId) {
        return submit(location, area, householdSize, need, medical, children, elderly, notes,
                clientRequestId, "WEB");
    }

    public RescueRequest submit(String location, String area, int householdSize, NeedType need,
                                boolean medical, boolean children, boolean elderly, String notes,
                                UUID clientRequestId, String source) {
        validate(location, area, householdSize);
        UUID id = clientRequestId != null ? clientRequestId : UUID.randomUUID();
        if (repo.exists(id.toString())) {
            throw new DuplicateRequestException("Duplicate request id: " + id);
        }
        RequestStatus status = network.isOnline() ? RequestStatus.PENDING : RequestStatus.QUEUED_OFFLINE;
        RescueRequest draft = new RescueRequest(id, location.trim(), area.trim(), householdSize, need,
                medical, children, elderly, notes == null ? "" : notes.trim(), status, clock.now(), null,
                0, List.of(), source);
        TriageResult score = triage.score(draft, clock.now());
        RescueRequest r = draft.withTriage(score.score(), score.breakdown());
        repo.save(r);
        audit.record("resident", "REQUEST_SUBMITTED", "Request " + id + " status=" + status + " source=" + source);
        events.publish("request.saved:" + id);
        return r;
    }

    public List<RescueRequest> listAll() {
        return repo.findAll().stream().map(this::refreshTriage).toList();
    }

    public Optional<RescueRequest> findById(String id) {
        return repo.findById(id).map(this::refreshTriage);
    }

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

    private RescueRequest refreshTriage(RescueRequest request) {
        if (request.status() != RequestStatus.PENDING && request.status() != RequestStatus.QUEUED_OFFLINE) {
            return request;
        }
        TriageResult result = triage.score(request, clock.now());
        if (request.storedPriorityScore() != result.score()
                || !request.scoreBreakdown().equals(result.breakdown())) {
            repo.updateTriage(request.id().toString(), result.score(), result.breakdown());
            return request.withTriage(result.score(), result.breakdown());
        }
        return request;
    }
}
