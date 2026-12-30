package com.rahatrelay.service;

import com.rahatrelay.generic.EventBus;
import com.rahatrelay.model.NeedType;
import com.rahatrelay.model.RequestStatus;
import com.rahatrelay.model.RescueRequest;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Level;
import java.util.logging.Logger;

/** Adds a staggered, non-destructive sample wave and checks its critical tickets for SLA aging. */
public class CrisisSurgeService implements AutoCloseable {
    private static final Logger LOGGER = Logger.getLogger(CrisisSurgeService.class.getName());
    private static final int PLANNED_REQUESTS = 10;
    private static final long REQUEST_SPACING_MILLIS = 1_500;
    private final RequestService requests;
    private final AuditService audit;
    private final EventBus<String> events;
    private final Clock clock;
    private final Duration slaThreshold;
    private final ScheduledExecutorService executor;
    private final java.util.Set<String> escalatedIds = ConcurrentHashMap.newKeySet();
    private final AtomicInteger submitted = new AtomicInteger();
    private final AtomicInteger completed = new AtomicInteger();
    private final AtomicInteger failed = new AtomicInteger();
    private final AtomicInteger slaAlerts = new AtomicInteger();
    private volatile boolean active;
    private volatile String runId;
    private volatile Instant startedAt;
    private volatile Instant completedAt;
    private volatile String message = "Ready — no surge is running.";

    public CrisisSurgeService(RequestService requests, AuditService audit, EventBus<String> events,
                              Clock clock) {
        this(requests, audit, events, clock, Duration.ofSeconds(30));
    }

    CrisisSurgeService(RequestService requests, AuditService audit, EventBus<String> events,
                       Clock clock, Duration slaThreshold) {
        this.requests = requests;
        this.audit = audit;
        this.events = events;
        this.clock = clock;
        this.slaThreshold = slaThreshold;
        this.executor = Executors.newScheduledThreadPool(3, runnable -> {
            Thread thread = new Thread(runnable, "rahatrelay-crisis-surge");
            thread.setDaemon(true);
            return thread;
        });
        executor.scheduleAtFixedRate(this::checkSla, 1, 1, TimeUnit.SECONDS);
    }

    public synchronized boolean start(String actor) {
        if (active) return false;
        active = true;
        runId = UUID.randomUUID().toString();
        startedAt = clock.now();
        completedAt = null;
        submitted.set(0);
        completed.set(0);
        failed.set(0);
        slaAlerts.set(0);
        escalatedIds.clear();
        message = "Crisis surge started — 0 of " + PLANNED_REQUESTS + " requests submitted.";
        audit.record(actor, "CRISIS_SURGE_STARTED", "Started surge " + runId + " with " + PLANNED_REQUESTS + " requests");
        events.publish("surge.started:" + runId);

        List<Sample> samples = samples();
        for (int i = 0; i < samples.size(); i++) {
            Sample sample = samples.get(i);
            executor.schedule(() -> addSample(sample), i * REQUEST_SPACING_MILLIS, TimeUnit.MILLISECONDS);
        }
        return true;
    }

    public SurgeStatus status() {
        return new SurgeStatus(active, runId, PLANNED_REQUESTS, submitted.get(), failed.get(),
                slaAlerts.get(), startedAt == null ? null : startedAt.toString(),
                completedAt == null ? null : completedAt.toString(), message);
    }

    private void addSample(Sample sample) {
        try {
            requests.submit(sample.location, sample.area, sample.householdSize, sample.need,
                    sample.medical, sample.children, sample.elderly, sample.notes, UUID.randomUUID(),
                    "CRISIS_SURGE");
            int count = submitted.incrementAndGet();
            message = "Crisis surge running — " + count + " of " + PLANNED_REQUESTS + " requests submitted.";
        } catch (RuntimeException e) {
            int failureCount = failed.incrementAndGet();
            LOGGER.log(Level.WARNING, "Could not add crisis surge sample", e);
            message = "Crisis surge: " + failureCount + " sample(s) could not be added.";
            events.publish("surge.sample_failed:" + e.getMessage());
        } finally {
            if (completed.incrementAndGet() == PLANNED_REQUESTS) {
                active = false;
                completedAt = clock.now();
                message = "Crisis surge complete — " + submitted.get() + " requests added. Existing records were kept.";
                audit.record("system", "CRISIS_SURGE_COMPLETED",
                        "Surge " + runId + " added " + submitted.get() + " of " + PLANNED_REQUESTS + " requests");
                events.publish("surge.completed:" + runId);
            } else {
                events.publish("surge.progress:" + submitted.get() + "/" + PLANNED_REQUESTS);
            }
        }
    }

    private void checkSla() {
        // Skip the full-table scan while nothing is running: only samples injected by a
        // surge are ever considered, so scanning an idle desk wastes a query every second.
        if (!active) return;
        try {
            Instant now = clock.now();
            for (RescueRequest request : requests.listAll()) {
                if (!"CRISIS_SURGE".equals(request.source())
                        || request.status() != RequestStatus.PENDING
                        || request.storedPriorityScore() < 80
                        || Duration.between(request.createdAt(), now).compareTo(slaThreshold) < 0
                        || !escalatedIds.add(request.id().toString())) {
                    continue;
                }
                int count = slaAlerts.incrementAndGet();
                message = "SLA alert: critical request " + request.id() + " has waited "
                        + slaThreshold.toSeconds() + " seconds.";
                audit.record("system", "SLA_ESCALATION",
                        "Critical surge request " + request.id() + " remains pending beyond "
                                + slaThreshold.toSeconds() + " seconds");
                events.publish("surge.sla_alert:" + request.id() + ":" + count);
            }
        } catch (RuntimeException e) {
            LOGGER.log(Level.WARNING, "Crisis surge SLA check failed", e);
        }
    }

    private List<Sample> samples() {
        return List.of(
                new Sample("Canal View Street 9", "Sector A", 7, NeedType.MEDICAL, true, true, true, "Trapped family; urgent medical help"),
                new Sample("Gulshan Main Road", "Sector B", 4, NeedType.RESCUE, false, true, false, "Water rising near the entrance"),
                new Sample("North Market", "Sector C", 3, NeedType.FOOD, false, false, true, "Food and drinking water needed"),
                new Sample("School Road Shelter Point", "Sector D", 6, NeedType.SHELTER, false, true, false, "Shelter needed for children"),
                new Sample("Canal Bridge Homes", "Sector A", 5, NeedType.RESCUE, false, true, true, "People trapped on the upper floor"),
                new Sample("Clinic Lane", "Sector C", 2, NeedType.MEDICAL, true, false, true, "Urgent medicine and evacuation"),
                new Sample("East Park", "Sector D", 8, NeedType.FOOD, false, true, true, "Food packs requested"),
                new Sample("Bus Depot", "Sector B", 3, NeedType.RESCUE, false, false, false, "Road is flooded; urgent evacuation"),
                new Sample("Riverbend Homes", "Sector A", 9, NeedType.SHELTER, false, true, true, "Families need a safe shelter"),
                new Sample("West Clinic", "Sector C", 4, NeedType.MEDICAL, true, false, false, "Urgent medical assistance")
        );
    }

    @Override
    public void close() {
        executor.shutdownNow();
        try {
            executor.awaitTermination(2, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public record SurgeStatus(boolean active, String runId, int planned, int submitted, int failed,
                              int slaAlerts, String startedAt, String completedAt, String message) {
    }

    private record Sample(String location, String area, int householdSize, NeedType need, boolean medical,
                          boolean children, boolean elderly, String notes) {
    }
}
