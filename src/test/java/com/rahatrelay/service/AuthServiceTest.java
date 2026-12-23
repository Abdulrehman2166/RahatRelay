package com.rahatrelay.service;

import com.rahatrelay.model.AccountStatus;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.Database;
import com.rahatrelay.repository.SqliteUserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

class AuthServiceTest {
    @TempDir
    Path tempDir;

    @Test
    void locksAccountAfterRepeatedInvalidPasswords() {
        Database db = new Database(tempDir.resolve("auth.db").toString());
        db.init();
        SqliteUserRepository users = new SqliteUserRepository(db);
        AuthService auth = new AuthService(users, new PasswordHasher());
        auth.register("resident", "correct-password", UserRole.RESIDENT);

        for (int attempt = 0; attempt < 5; attempt++) {
            assertFalse(auth.login("resident", "incorrect-password").isOk());
        }

        assertEquals(AccountStatus.LOCKED, users.findByUsername("resident").orElseThrow().status());
        assertEquals("Account locked. Contact an agency administrator.",
                auth.login("resident", "correct-password").error());
    }

    @Test
    void invalidCredentialsDoNotRevealWhetherUsernameExists() {
        Database db = new Database(tempDir.resolve("enumeration.db").toString());
        db.init();
        AuthService auth = new AuthService(new SqliteUserRepository(db), new PasswordHasher());
        auth.register("known", "correct-password", UserRole.RESIDENT);

        assertEquals(auth.login("missing", "incorrect-password").error(),
                auth.login("known", "incorrect-password").error());
    }
}
