package com.rahatrelay.service;

import com.rahatrelay.exception.DuplicateRequestException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.generic.Result;
import com.rahatrelay.model.AccountStatus;
import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.SqliteUserRepository;

import java.util.Locale;
import java.util.Optional;
import java.util.Set;

public class AuthService {
    private static final int FAILED_LOGIN_LIMIT = 5;
    private static final Set<UserRole> SELF_REGISTER_ROLES = Set.of(UserRole.RESIDENT, UserRole.VOLUNTEER);
    private final SqliteUserRepository users;
    private final PasswordHasher hasher;

    public record RegisteredAccount(User user, String phone) {}

    public AuthService(SqliteUserRepository users, PasswordHasher hasher) {
        this.users = users;
        this.hasher = hasher;
    }

    public void register(String username, String password, UserRole role) {
        register(username, password, "", role);
    }

    public void register(String username, String password, String displayName, UserRole role) {
        String salt = hasher.newSaltBase64();
        String hash = hasher.hashBase64(password, salt);
        users.save(new User(username, role, salt, hash,
                AccountStatus.ACTIVE, "demo-org", "demo-district", 0, displayName));
    }

    /** Self-registration endpoint policy: validates inputs, strictly limits role to RESIDENT/VOLUNTEER, enforces uniqueness. */
    public RegisteredAccount registerSelf(String fullName, String username, String phone,
                                          String password, String requestedRole) {
        String cleanName = GreetingService.requireName(fullName);
        String cleanUsername = username == null ? "" : username.trim();
        if (!cleanUsername.matches("[A-Za-z0-9._-]{3,32}")) {
            throw new ValidationException("Username must be 3-32 letters, digits, dots, underscores or hyphens.");
        }
        String cleanPhone = phone == null ? "" : phone.trim().replaceAll("[\\s()-]", "");
        if (!cleanPhone.isEmpty() && !cleanPhone.matches("\\+?[0-9]{7,15}")) {
            throw new ValidationException("Enter a valid phone number (7-15 digits, optional +).");
        }
        if (password == null || password.isBlank() || password.length() < 8 || password.length() > 128) {
            throw new ValidationException("Password must be at least 8 characters.");
        }
        UserRole role;
        if (requestedRole == null || requestedRole.isBlank()) {
            role = UserRole.RESIDENT;
        } else {
            try {
                role = UserRole.valueOf(requestedRole.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new ValidationException("Unsupported role. Choose RESIDENT or VOLUNTEER.");
            }
            if (!SELF_REGISTER_ROLES.contains(role)) {
                throw new SecurityException("Self-registration is restricted to RESIDENT or VOLUNTEER roles.");
            }
        }
        String salt = hasher.newSaltBase64();
        String hash = hasher.hashBase64(password, salt);
        User newUser = new User(cleanUsername, role, salt, hash,
                AccountStatus.ACTIVE, "demo-org", "demo-district", 0, cleanName);
        if (!users.createIfAbsent(newUser, cleanPhone)) {
            throw new DuplicateRequestException("That username is already registered.");
        }
        return new RegisteredAccount(newUser, cleanPhone);
    }

    public String updateDisplayName(String username, String displayName) {
        String clean = GreetingService.requireName(displayName);
        if (!users.updateDisplayName(username, clean)) {
            throw new IllegalArgumentException("User not found.");
        }
        return clean;
    }

    public Result<User> login(String username, String password) {
        if (username == null || username.isBlank() || password == null || password.isBlank()) {
            return Result.fail("Invalid username or password");
        }
        Optional<User> found = users.findByUsername(username);
        if (found.isEmpty()) return Result.fail("Invalid username or password");
        User user = found.get();
        if (!hasher.matches(password, user.saltBase64(), user.hashBase64())) {
            users.recordFailedLogin(username, FAILED_LOGIN_LIMIT);
            return Result.fail("Invalid username or password");
        }
        if (user.status() == AccountStatus.LOCKED) {
            return Result.fail("Account locked. Contact an agency administrator.");
        }
        if (user.status() != AccountStatus.ACTIVE) {
            return Result.fail("Account is " + user.status().name().toLowerCase().replace('_', ' ') + ".");
        }
        users.clearFailedLogins(username);
        return Result.ok(user);
    }
}
