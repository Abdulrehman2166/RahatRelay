package com.rahatrelay.service;

import com.rahatrelay.generic.Result;
import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.SqliteUserRepository;

import java.util.Optional;

public class AuthService {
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
        Optional<User> found = users.findByUsername(username);
        if (found.isEmpty()) return Result.fail("Unknown user");
        User user = found.get();
        if (!hasher.matches(password, user.saltBase64(), user.hashBase64())) {
            return Result.fail("Wrong password");
        }
        return Result.ok(user);
    }
}
