package com.rahatrelay.service;

import com.rahatrelay.model.AccountStatus;

import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;

public final class AccountStateMachine {
    private static final Map<AccountStatus, Set<AccountStatus>> TRANSITIONS = createTransitions();

    private AccountStateMachine() {
    }

    public static boolean canTransition(AccountStatus from, AccountStatus to) {
        return from != null && to != null && TRANSITIONS.getOrDefault(from, Set.of()).contains(to);
    }

    private static Map<AccountStatus, Set<AccountStatus>> createTransitions() {
        Map<AccountStatus, Set<AccountStatus>> transitions = new EnumMap<>(AccountStatus.class);
        transitions.put(AccountStatus.PENDING_APPROVAL,
                EnumSet.of(AccountStatus.ACTIVE, AccountStatus.DEACTIVATED));
        transitions.put(AccountStatus.ACTIVE,
                EnumSet.of(AccountStatus.SUSPENDED, AccountStatus.DEACTIVATED, AccountStatus.LOCKED));
        transitions.put(AccountStatus.LOCKED,
                EnumSet.of(AccountStatus.ACTIVE, AccountStatus.SUSPENDED, AccountStatus.DEACTIVATED));
        transitions.put(AccountStatus.SUSPENDED,
                EnumSet.of(AccountStatus.ACTIVE, AccountStatus.DEACTIVATED));
        transitions.put(AccountStatus.DEACTIVATED, EnumSet.noneOf(AccountStatus.class));
        return Map.copyOf(transitions);
    }
}
