package com.rahatrelay.service;

import com.rahatrelay.model.AccountStatus;
import com.rahatrelay.model.Permission;
import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.SqliteUserRepository;

public class AccountLifecycleService {
    private final SqliteUserRepository users;
    private final AuditService audit;

    public AccountLifecycleService(SqliteUserRepository users, AuditService audit) {
        this.users = users;
        this.audit = audit;
    }

    public User transition(User actor, String targetUsername, AccountStatus targetStatus, String reason) {
        if (actor == null || !RolePermissions.allows(actor.role(), Permission.USERS_MANAGE)) {
            throw new SecurityException("You do not have permission to change account status.");
        }
        if (targetUsername == null || targetUsername.isBlank()) {
            throw new IllegalArgumentException("Target username is required.");
        }
        if (targetUsername.equals(actor.username())) {
            throw new IllegalArgumentException("You cannot change your own account status.");
        }
        if (targetStatus == AccountStatus.SUSPENDED || targetStatus == AccountStatus.DEACTIVATED) {
            if (reason == null || reason.isBlank()) {
                throw new IllegalArgumentException("A reason is required for this account change.");
            }
        }

        User target = users.findByUsername(targetUsername)
                .orElseThrow(() -> new IllegalArgumentException("Account not found."));
        if (actor.role() == UserRole.AGENCY_ADMIN
                && !actor.organizationId().equals(target.organizationId())) {
            throw new SecurityException("Account is outside your organization.");
        }
        if (actor.role() != UserRole.SUPER_ADMIN && actor.role() != UserRole.ADMIN
                && (target.role() == UserRole.SUPER_ADMIN || target.role() == UserRole.ADMIN)) {
            throw new SecurityException("You cannot change a platform administrator account.");
        }
        if (!AccountStateMachine.canTransition(target.status(), targetStatus)) {
            throw new IllegalArgumentException(
                    "Account cannot transition from " + target.status() + " to " + targetStatus + ".");
        }
        if (isAdministrator(target.role()) && targetStatus != AccountStatus.ACTIVE
                && users.countActiveAdministrators() <= 1) {
            throw new IllegalArgumentException("The last active administrator cannot be disabled.");
        }
        if (!users.updateStatus(target.username(), target.status(), targetStatus)) {
            throw new IllegalStateException("Account changed concurrently; reload and try again.");
        }
        audit.record(actor.username(), "ACCOUNT_STATUS_CHANGED",
                "target=" + target.username() + ",from=" + target.status() + ",to=" + targetStatus
                        + ",reason=" + (reason == null ? "" : reason.trim()));
        return users.findByUsername(target.username()).orElseThrow();
    }

    private boolean isAdministrator(UserRole role) {
        return role == UserRole.ADMIN || role == UserRole.AGENCY_ADMIN || role == UserRole.SUPER_ADMIN;
    }
}
