package com.rahatrelay.service;

import com.rahatrelay.model.Permission;
import com.rahatrelay.model.UserRole;

import java.util.Collections;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Server-side source of truth for role permissions. */
public final class RolePermissions {
    private static final Set<Permission> BASIC_OPERATIONS = EnumSet.of(
            Permission.REQUESTS_READ,
            Permission.REQUESTS_CREATE,
            Permission.RESOURCES_READ,
            Permission.DONATIONS_READ
    );
    private static final Set<Permission> COORDINATOR_OPERATIONS = union(
            BASIC_OPERATIONS,
            EnumSet.of(
                    Permission.REQUESTS_ASSIGN,
                    Permission.RESOURCES_MANAGE,
                    Permission.DONATIONS_MANAGE,
                    Permission.DONATIONS_CLAIM,
                    Permission.AUDIT_READ,
                    Permission.AUDIT_VERIFY,
                    Permission.DEMO_SURGE,
                    Permission.SHELTERS_READ
            )
    );
    private static final Set<Permission> AGENCY_ADMIN_OPERATIONS = union(
            COORDINATOR_OPERATIONS,
            EnumSet.of(
                    Permission.USERS_MANAGE,
                    Permission.INVITATIONS_MANAGE,
                    Permission.SHELTERS_MANAGE,
                    Permission.REPORTS_READ
            )
    );
    private static final Map<UserRole, Set<Permission>> PERMISSIONS = createPermissions();

    private RolePermissions() {
    }

    public static boolean allows(UserRole role, Permission permission) {
        return role != null && permission != null
                && PERMISSIONS.getOrDefault(role, Set.of()).contains(permission);
    }

    public static Set<Permission> forRole(UserRole role) {
        if (role == null) return Set.of();
        return PERMISSIONS.getOrDefault(role, Set.of());
    }

    public static List<String> codesFor(UserRole role) {
        return forRole(role).stream().map(Permission::code).sorted().toList();
    }

    private static Map<UserRole, Set<Permission>> createPermissions() {
        Map<UserRole, Set<Permission>> permissions = new EnumMap<>(UserRole.class);
        permissions.put(UserRole.RESIDENT, union(BASIC_OPERATIONS, EnumSet.of(
                Permission.PROFILE_READ,
                Permission.PROFILE_UPDATE
        )));
        permissions.put(UserRole.VOLUNTEER, union(BASIC_OPERATIONS, EnumSet.of(
                Permission.DONATIONS_CREATE,
                Permission.DONATIONS_CLAIM,
                Permission.PROFILE_READ,
                Permission.PROFILE_UPDATE,
                Permission.VOLUNTEER_AVAILABILITY_UPDATE,
                Permission.VOLUNTEER_RUNS_READ,
                Permission.VOLUNTEER_RUNS_UPDATE
        )));
        permissions.put(UserRole.DONOR, union(BASIC_OPERATIONS, EnumSet.of(
                Permission.DONATIONS_CREATE,
                Permission.DONATIONS_CLAIM,
                Permission.PROFILE_READ,
                Permission.PROFILE_UPDATE
        )));
        permissions.put(UserRole.SHELTER_MANAGER, union(BASIC_OPERATIONS, EnumSet.of(
                Permission.DONATIONS_CLAIM,
                Permission.SHELTERS_READ,
                Permission.SHELTERS_MANAGE,
                Permission.PROFILE_READ,
                Permission.PROFILE_UPDATE
        )));
        permissions.put(UserRole.PROVIDER, union(BASIC_OPERATIONS, EnumSet.of(
                Permission.PROFILE_READ,
                Permission.PROFILE_UPDATE,
                Permission.LISTINGS_CREATE,
                Permission.HOME_REQUESTS_MANAGE
        )));
        permissions.put(UserRole.COORDINATOR, union(COORDINATOR_OPERATIONS, EnumSet.of(
                Permission.LISTINGS_APPROVE,
                Permission.HOME_REQUESTS_MANAGE
        )));
        permissions.put(UserRole.AGENCY_ADMIN, union(AGENCY_ADMIN_OPERATIONS, EnumSet.of(
                Permission.LISTINGS_CREATE,
                Permission.LISTINGS_APPROVE,
                Permission.HOME_REQUESTS_MANAGE
        )));
        permissions.put(UserRole.AUDITOR, EnumSet.of(
                Permission.REQUESTS_READ,
                Permission.RESOURCES_READ,
                Permission.DONATIONS_READ,
                Permission.AUDIT_READ,
                Permission.REPORTS_READ
        ));

        EnumSet<Permission> superAdmin = EnumSet.allOf(Permission.class);
        permissions.put(UserRole.SUPER_ADMIN, Collections.unmodifiableSet(superAdmin));
        // ADMIN remains the local demo's legacy all-powerful role.
        permissions.put(UserRole.ADMIN, Collections.unmodifiableSet(EnumSet.copyOf(superAdmin)));
        return Collections.unmodifiableMap(permissions);
    }

    private static Set<Permission> union(Set<Permission> first, Set<Permission> second) {
        EnumSet<Permission> result = EnumSet.noneOf(Permission.class);
        result.addAll(first);
        result.addAll(second);
        return Collections.unmodifiableSet(result);
    }
}
