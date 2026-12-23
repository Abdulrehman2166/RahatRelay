package com.rahatrelay.service;

import com.rahatrelay.model.AccountStatus;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.Database;
import com.rahatrelay.repository.SqliteInvitationRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;

import static org.junit.jupiter.api.Assertions.*;

class InvitationServiceTest {
    @TempDir
    Path tempDir;

    @Test
    void inviteIsSingleUseAndCreatesUserInsideItsOrganization() {
        Database db = new Database(tempDir.resolve("invite.db").toString());
        db.init();
        new AuthService(new com.rahatrelay.repository.SqliteUserRepository(db), new PasswordHasher())
                .register("admin", "admin123", UserRole.ADMIN);
        InvitationService service = new InvitationService(new SqliteInvitationRepository(db), new PasswordHasher());
        var invite = service.create("demo-org", "demo-district", UserRole.COORDINATOR,
                "admin", Duration.ofHours(1));

        var user = service.accept(invite.token(), "new-coordinator", "+923001234567",
                "a-long-demo-password", Instant.now());

        assertEquals(UserRole.COORDINATOR, user.role());
        assertEquals("demo-org", user.organizationId());
        assertEquals(AccountStatus.ACTIVE, user.status());
        assertFalse(service.isPending(invite.token(), Instant.now()));
        assertThrows(IllegalArgumentException.class, () -> service.accept(invite.token(), "another-user",
                "+923001234567", "another-long-password", Instant.now()));
    }

    @Test
    void preventsInvitingPrivilegedPlatformRoles() {
        Database db = new Database(tempDir.resolve("invite-policy.db").toString());
        db.init();
        InvitationService service = new InvitationService(new SqliteInvitationRepository(db), new PasswordHasher());

        assertThrows(IllegalArgumentException.class, () -> service.create(
                "demo-org", "demo-district", UserRole.SUPER_ADMIN, "admin", Duration.ofHours(1)));
    }
}
