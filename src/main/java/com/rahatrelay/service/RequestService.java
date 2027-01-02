package com.rahatrelay.service;

import com.rahatrelay.exception.DuplicateRequestException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.*;
import com.rahatrelay.repository.SqliteRequestRepository;

import java.time.Instant;
import java.util.ArrayList;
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
                clientRequestId, "WEB", null);
    }

    public RescueRequest submit(String location, String area, int householdSize, NeedType need,
                                boolean medical, boolean children, boolean elderly, String notes,
                                UUID clientRequestId, String source) {
        return submit(location, area, householdSize, need, medical, children, elderly, notes,
                clientRequestId, source, null);
    }

    public RescueRequest submit(String location, String area, int householdSize, NeedType need,
                                boolean medical, boolean children, boolean elderly, String notes,
                                UUID clientRequestId, String source, String email) {
        validate(location, area, householdSize);
        UUID id = clientRequestId != null ? clientRequestId : UUID.randomUUID();
        RequestStatus status = network.isOnline() ? RequestStatus.PENDING : RequestStatus.QUEUED_OFFLINE;
        RescueRequest draft = new RescueRequest(id, location.trim(), area.trim(), householdSize, need,
                medical, children, elderly, notes == null ? "" : notes.trim(), status, clock.now(), null,
                0, List.of(), source, email);
        TriageResult score = triage.score(draft, clock.now());
        RescueRequest r = draft.withTriage(score.score(), score.breakdown());
        if (!repo.insertIfAbsent(r)) {
            throw new DuplicateRequestException("Duplicate request id: " + id);
        }
        audit.record("resident", "REQUEST_SUBMITTED", "Request " + id + " status=" + status + " source=" + source);
        events.publish("request.saved:" + id);
        return r;
    }

    /**
     * Queue read path. Recomputes the live triage score for every pending ticket and persists
     * only the rows whose score actually changed. Changed rows are written in a single
     * connection/transaction ({@link SqliteRequestRepository#updateTriageBatch}) instead of one
     * connection per row, so opening the queue stays O(1) connections as the backlog grows.
     */
    public List<RescueRequest> listAll() {
        List<RescueRequest> all = repo.findAll();
        List<RescueRequest> refreshed = new ArrayList<>(all.size());
        List<SqliteRequestRepository.TriageUpdate> changed = new ArrayList<>();
        Instant now = clock.now();
        for (RescueRequest request : all) {
            if (request.status() != RequestStatus.PENDING && request.status() != RequestStatus.QUEUED_OFFLINE) {
                refreshed.add(request);
                continue;
            }
            TriageResult result = triage.score(request, now);
            if (request.storedPriorityScore() != result.score()
                    || !request.scoreBreakdown().equals(result.breakdown())) {
                changed.add(new SqliteRequestRepository.TriageUpdate(
                        request.id().toString(), result.score(), result.breakdown()));
                refreshed.add(request.withTriage(result.score(), result.breakdown()));
            } else {
                refreshed.add(request);
            }
        }
        if (!changed.isEmpty()) {
            repo.updateTriageBatch(changed);
        }
        return refreshed;
    }

    public Optional<RescueRequest> findById(String id) {
        return repo.findById(id).map(this::refreshTriage);
    }

    public void markSynced(String id) {
        RescueRequest r = repo.findById(id).orElseThrow(() -> new ValidationException("Request not found"));
        if (r.status() == RequestStatus.QUEUED_OFFLINE
                && repo.casStatus(id, RequestStatus.QUEUED_OFFLINE, RequestStatus.PENDING, null)) {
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
