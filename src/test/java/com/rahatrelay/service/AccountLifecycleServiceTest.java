package com.rahatrelay.service;

import com.rahatrelay.fake.FakeClock;
import com.rahatrelay.model.AccountStatus;
import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.Database;
import com.rahatrelay.repository.SqliteAuditRepository;
import com.rahatrelay.repository.SqliteUserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;

import static org.junit.jupiter.api.Assertions.*;

class AccountLifecycleServiceTest {
    @TempDir
    Path tempDir;

    @Test
    void agencyAdminCanApproveScopedPendingAccountAndAuditIt() {
        Database db = new Database(tempDir.resolve("approval.db").toString());
        db.init();
        SqliteUserRepository users = new SqliteUserRepository(db);
        User agency = user("agency", UserRole.AGENCY_ADMIN, AccountStatus.ACTIVE, "org-a");
        User volunteer = user("volunteer", UserRole.VOLUNTEER, AccountStatus.PENDING_APPROVAL, "org-a");
        users.save(agency);
        users.save(volunteer);
        AuditService audit = new AuditService(new SqliteAuditRepository(db),
                new FakeClock(Instant.parse("2026-12-17T00:00:00Z")));
        AccountLifecycleService service = new AccountLifecycleService(users, audit);

        User approved = service.transition(agency, "volunteer", AccountStatus.ACTIVE, "");

        assertEquals(AccountStatus.ACTIVE, approved.status());
        assertEquals("ACCOUNT_STATUS_CHANGED", audit.all().get(0).action());
    }

    @Test
    void requiresReasonAndPreventsCrossOrganizationOrSelfAdminChanges() {
        Database db = new Database(tempDir.resolve("status-guards.db").toString());
        db.init();
        SqliteUserRepository users = new SqliteUserRepository(db);
        User agency = user("agency", UserRole.AGENCY_ADMIN, AccountStatus.ACTIVE, "org-a");
        User volunteer = user("volunteer", UserRole.VOLUNTEER, AccountStatus.ACTIVE, "org-a");
        User outside = user("outside", UserRole.VOLUNTEER, AccountStatus.ACTIVE, "org-b");
        User onlyAdmin = user("root", UserRole.SUPER_ADMIN, AccountStatus.ACTIVE, "org-a");
        users.save(agency);
        users.save(volunteer);
        users.save(outside);
        users.save(onlyAdmin);
        AccountLifecycleService service = new AccountLifecycleService(users,
                new AuditService(new SqliteAuditRepository(db),
                        new FakeClock(Instant.parse("2026-12-17T00:00:00Z"))));

        assertThrows(IllegalArgumentException.class,
                () -> service.transition(agency, "volunteer", AccountStatus.SUSPENDED, ""));
        assertThrows(SecurityException.class,
                () -> service.transition(agency, "outside", AccountStatus.SUSPENDED, "review"));
        assertThrows(SecurityException.class,
                () -> service.transition(agency, "root", AccountStatus.SUSPENDED, "review"));
        assertThrows(IllegalArgumentException.class,
                () -> service.transition(onlyAdmin, "root", AccountStatus.DEACTIVATED, "review"));
    }

    @Test
    void deactivatedAccountsCannotBeReactivated() {
        assertFalse(AccountStateMachine.canTransition(AccountStatus.DEACTIVATED, AccountStatus.ACTIVE));
        assertTrue(AccountStateMachine.canTransition(AccountStatus.PENDING_APPROVAL, AccountStatus.ACTIVE));
    }

    private User user(String username, UserRole role, AccountStatus status, String organizationId) {
        return new User(username, role, "salt", "hash", status, organizationId,
                organizationId + "-district", 0);
    }
}
