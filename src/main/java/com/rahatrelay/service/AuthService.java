package com.rahatrelay.service;

import com.rahatrelay.generic.Result;
import com.rahatrelay.model.AccountStatus;
import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.SqliteUserRepository;

import java.util.Optional;

public class AuthService {
    private static final int FAILED_LOGIN_LIMIT = 5;
    private final SqliteUserRepository users;
    private final PasswordHasher hasher;

    public AuthService(SqliteUserRepository users, PasswordHasher hasher) {
        this.users = users;
        this.hasher = hasher;
    }

    public void register(String username, String password, UserRole role) {
        String salt = hasher.newSaltBase64();
        String hash = hasher.hashBase64(password, salt);
        users.save(new User(username, role, salt, hash));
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
