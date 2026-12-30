package com.rahatrelay.service;

import com.rahatrelay.exception.AssignmentConflictException;
import com.rahatrelay.exception.ResourceUnavailableException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.RequestStatus;
import com.rahatrelay.model.RescueRequest;
import com.rahatrelay.repository.SqliteRequestRepository;
import com.rahatrelay.repository.SqliteResourceRepository;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Assigns a resource to a request.
 * A request lock prevents duplicate dispatches; a resource lock and conditional SQL update
 * prevent double-booking when concurrent coordinators assign different requests.
 */
public class AssignmentService {
    private final SqliteRequestRepository requests;
    private final SqliteResourceRepository resources;
    private final AuditService audit;
    private final EventBus<String> events;
    private final Map<String, ReentrantLock> requestLocks = new ConcurrentHashMap<>();
    private final Map<String, ReentrantLock> resourceLocks = new ConcurrentHashMap<>();

    public AssignmentService(SqliteRequestRepository requests, SqliteResourceRepository resources,
                             AuditService audit, EventBus<String> events) {
        this.requests = requests;
        this.resources = resources;
        this.audit = audit;
        this.events = events;
    }

    public boolean assign(String requestId, String resourceId, String coordinator) {
        if (requestId == null || requestId.isBlank() || resourceId == null || resourceId.isBlank()) {
            throw new ValidationException("requestId and resourceId required");
        }
        ReentrantLock requestLock = requestLocks.computeIfAbsent(requestId, k -> new ReentrantLock());
        ReentrantLock resourceLock = resourceLocks.computeIfAbsent(resourceId, k -> new ReentrantLock());
        boolean requestLocked = false;
        boolean resourceLocked = false;
        try {
            requestLocked = requestLock.tryLock(2, TimeUnit.SECONDS);
            if (!requestLocked) {
                audit.record(coordinator, "ASSIGN_TIMEOUT", "Lock busy for request " + requestId);
                throw new AssignmentConflictException("Request is busy, try again");
            }

            RescueRequest req = requests.findById(requestId).orElseThrow(() -> new ValidationException("Request not found"));
            if (req.status() != RequestStatus.PENDING) {
                throw new AssignmentConflictException("Request is not pending: " + req.status());
            }
            resources.findById(resourceId).orElseThrow(() -> new ValidationException("Resource not found"));

            resourceLocked = resourceLock.tryLock(2, TimeUnit.SECONDS);
            if (!resourceLocked) {
                audit.record(coordinator, "ASSIGN_TIMEOUT", "Lock busy for resource " + resourceId);
                throw new AssignmentConflictException("Resource is busy, try again");
            }

            // The request lock prevents two resources being reserved for the same request.
            boolean reserved = resources.reserveIfAvailable(resourceId, requestId);
            if (!reserved) {
                audit.record(coordinator, "ASSIGN_CONFLICT", "Resource already taken: " + resourceId);
                throw new ResourceUnavailableException("Resource already assigned: " + resourceId);
            }

            try {
                if (!requests.casStatus(requestId, RequestStatus.PENDING, RequestStatus.ASSIGNED, resourceId)) {
                    throw new AssignmentConflictException("Request status changed, try again");
                }
            } catch (RuntimeException e) {
                try {
                    resources.releaseIfAssigned(resourceId, requestId);
                } catch (RuntimeException cleanupError) {
                    e.addSuppressed(cleanupError);
                }
                throw e;
            }
            audit.record(coordinator, "ASSIGNED", "Request " + requestId + " -> " + resourceId);
            events.publish("assignment.created:" + requestId + ":" + resourceId);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssignmentConflictException("Assignment interrupted");
        } finally {
            if (resourceLocked) resourceLock.unlock();
            if (requestLocked) requestLock.unlock();
        }
    }

    /**
     * Marks an assigned request as completed and releases its reserved resource back to available.
     */
    public boolean complete(String requestId, String coordinator) {
        if (requestId == null || requestId.isBlank()) {
            throw new ValidationException("requestId required");
        }
        ReentrantLock requestLock = requestLocks.computeIfAbsent(requestId, k -> new ReentrantLock());
        boolean requestLocked = false;
        try {
            requestLocked = requestLock.tryLock(2, TimeUnit.SECONDS);
            if (!requestLocked) {
                audit.record(coordinator, "COMPLETE_TIMEOUT", "Lock busy for request " + requestId);
                throw new AssignmentConflictException("Request is busy, try again");
            }

            RescueRequest req = requests.findById(requestId)
                    .orElseThrow(() -> new ValidationException("Request not found"));
            if (req.status() != RequestStatus.ASSIGNED) {
                throw new AssignmentConflictException("Request is not assigned: " + req.status());
            }

            String resourceId = req.assignedResourceId();
            boolean released = false;
            if (resourceId != null && !resourceId.isBlank()) {
                ReentrantLock resourceLock = resourceLocks.computeIfAbsent(resourceId, k -> new ReentrantLock());
                boolean resourceLocked = false;
                try {
                    resourceLocked = resourceLock.tryLock(2, TimeUnit.SECONDS);
                    if (!resourceLocked) {
                        audit.record(coordinator, "COMPLETE_TIMEOUT", "Lock busy for resource " + resourceId);
                        throw new AssignmentConflictException("Resource is busy, try again");
                    }
                    released = resources.releaseIfAssigned(resourceId, requestId);
                    try {
                        if (!requests.casStatus(requestId, RequestStatus.ASSIGNED,
                                RequestStatus.COMPLETED, resourceId)) {
                            throw new AssignmentConflictException("Request status changed, try again");
                        }
                    } catch (RuntimeException e) {
                        if (released) {
                            try {
                                resources.reserveIfAvailable(resourceId, requestId);
                            } catch (RuntimeException cleanupError) {
                                e.addSuppressed(cleanupError);
                            }
                        }
                        throw e;
                    }
                } finally {
                    if (resourceLocked) resourceLock.unlock();
                }
            } else {
                if (!requests.casStatus(requestId, RequestStatus.ASSIGNED, RequestStatus.COMPLETED, null)) {
                    throw new AssignmentConflictException("Request status changed, try again");
                }
            }

            audit.record(coordinator, "COMPLETED",
                    "Completed request " + requestId + (resourceId == null ? "" : " (released " + resourceId + ")"));
            events.publish("request.completed:" + requestId);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssignmentConflictException("Completion interrupted");
        } finally {
            if (requestLocked) requestLock.unlock();
        }
    }
}
