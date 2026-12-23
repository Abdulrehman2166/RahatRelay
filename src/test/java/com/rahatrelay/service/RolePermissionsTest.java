package com.rahatrelay.service;

import com.rahatrelay.model.Permission;
import com.rahatrelay.model.UserRole;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class RolePermissionsTest {
    @Test
    void operationalPermissionsAreRoleSpecific() {
        assertTrue(RolePermissions.allows(UserRole.COORDINATOR, Permission.REQUESTS_ASSIGN));
        assertFalse(RolePermissions.allows(UserRole.VOLUNTEER, Permission.REQUESTS_ASSIGN));
        assertTrue(RolePermissions.allows(UserRole.AGENCY_ADMIN, Permission.INVITATIONS_MANAGE));
        assertFalse(RolePermissions.allows(UserRole.AGENCY_ADMIN, Permission.TENANTS_MANAGE));
        assertTrue(RolePermissions.allows(UserRole.SUPER_ADMIN, Permission.TENANTS_MANAGE));
    }

    @Test
    void auditorIsReadOnlyAndPermissionCodesRemainStable() {
        assertTrue(RolePermissions.allows(UserRole.AUDITOR, Permission.AUDIT_READ));
        assertFalse(RolePermissions.allows(UserRole.AUDITOR, Permission.REQUESTS_ASSIGN));
        assertFalse(RolePermissions.allows(UserRole.AUDITOR, Permission.USERS_MANAGE));
        assertTrue(RolePermissions.codesFor(UserRole.COORDINATOR).contains("requests.assign"));
    }
}
