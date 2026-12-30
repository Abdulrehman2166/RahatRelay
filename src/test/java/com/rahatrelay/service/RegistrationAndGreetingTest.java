package com.rahatrelay.service;

import com.rahatrelay.exception.DuplicateRequestException;
import com.rahatrelay.exception.ValidationException;
import com.rahatrelay.model.UserRole;
import com.rahatrelay.repository.Database;
import com.rahatrelay.repository.SqliteUserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Tests for self-registration (POST /api/register) and personalized greeting.
 *
 * Validates:
 * 1. Successful RESIDENT self-registration produces the "Assalam-o-Alaikum, <fullName>!" greeting.
 * 2. Duplicate username returns a DuplicateRequestException (HTTP 409 Conflict).
 * 3. Self-assigning ADMIN or COORDINATOR is blocked by SecurityException (HTTP 403).
 * 4. The full greeting structure (English + Urdu) is correct for each registered user.
 */
class RegistrationAndGreetingTest {

    @TempDir
    Path tempDir;

    private AuthService authService(String dbName) {
        Database db = new Database(tempDir.resolve(dbName).toString());
        db.init();
        return new AuthService(new SqliteUserRepository(db), new PasswordHasher());
    }

    // ── 1. Successful resident self-registration returns greeting ────────────
    @Test
    void successfulResidentRegistration_returnsPersonalisedGreeting() {
        AuthService auth = authService("reg-success.db");

        AuthService.RegisteredAccount account = auth.registerSelf(
                "Fatima Noor",    // fullName → used in greeting
                "fatima_noor",    // username
                "+923001234567",  // phone
                "Secure@Pass1",   // password (≥8 chars)
                "RESIDENT"        // role
        );

        // Returned user has the right details
        assertEquals("fatima_noor", account.user().username());
        assertEquals(UserRole.RESIDENT, account.user().role());
        assertEquals("Fatima Noor", account.user().displayName());
        assertEquals("+923001234567", account.phone());

        // Greeting is "Assalam-o-Alaikum, <fullName>!"
        GreetingService.Greeting g = GreetingService.greet(account.user());
        assertEquals("Assalam-o-Alaikum, Fatima Noor!", g.greeting());
        assertEquals("السلام علیکم، Fatima Noor!", g.urduGreeting());
        assertEquals("Fatima Noor", g.name());
        assertEquals(UserRole.RESIDENT, g.role());

        // Subtitle is role-aware and non-blank
        assertFalse(g.subtitle().isBlank());
        assertFalse(g.urduSubtitle().isBlank());
    }

    // ── 2. Duplicate username returns 409-equivalent exception ───────────────
    @Test
    void duplicateUsername_throwsDuplicateRequestException() {
        AuthService auth = authService("reg-dup.db");

        auth.registerSelf("Ahmed Khan", "ahmed123", "", "Password1!", "RESIDENT");

        // Second attempt with the same username must throw
        assertThrows(DuplicateRequestException.class, () ->
                auth.registerSelf("Ahmed Duplicate", "ahmed123", "", "AnotherPass2!", "VOLUNTEER")
        );
    }

    // ── 3. Blocking self-assigned ADMIN role (HTTP 403) ─────────────────────
    @Test
    void selfAssignedAdmin_throwsSecurityException() {
        AuthService auth = authService("reg-admin.db");

        assertThrows(SecurityException.class, () ->
                auth.registerSelf("Evil Admin", "evil_admin", "", "GoodPass1!", "ADMIN")
        );
    }

    // ── 4. Blocking self-assigned COORDINATOR role ───────────────────────────
    @Test
    void selfAssignedCoordinator_throwsSecurityException() {
        AuthService auth = authService("reg-coord.db");

        assertThrows(SecurityException.class, () ->
                auth.registerSelf("Sneaky Coord", "sneaky_coord", "", "Password1!", "COORDINATOR")
        );
    }

    // ── 5. Invalid username formats are rejected ─────────────────────────────
    @Test
    void invalidUsername_throwsValidationException() {
        AuthService auth = authService("reg-invalid.db");

        // Too short
        assertThrows(ValidationException.class, () ->
                auth.registerSelf("Test User", "ab", "", "Password1!", "RESIDENT")
        );
        // Contains space
        assertThrows(ValidationException.class, () ->
                auth.registerSelf("Test User", "has space", "", "Password1!", "RESIDENT")
        );
        // Contains special char
        assertThrows(ValidationException.class, () ->
                auth.registerSelf("Test User", "has@at", "", "Password1!", "RESIDENT")
        );
    }

    // ── 6. Short password is rejected ────────────────────────────────────────
    @Test
    void shortPassword_throwsValidationException() {
        AuthService auth = authService("reg-pass.db");

        assertThrows(ValidationException.class, () ->
                auth.registerSelf("Test User", "testuser1", "", "1234567", "RESIDENT") // 7 chars
        );
    }

    // ── 7. Missing full name is rejected ─────────────────────────────────────
    @Test
    void blankFullName_throwsIllegalArgumentException() {
        AuthService auth = authService("reg-name.db");

        assertThrows(IllegalArgumentException.class, () ->
                auth.registerSelf("  ", "validuser", "", "Password1!", "RESIDENT")
        );
        assertThrows(IllegalArgumentException.class, () ->
                auth.registerSelf("", "validuser2", "", "Password1!", "RESIDENT")
        );
    }

    // ── 8. VOLUNTEER is a permitted self-registration role ───────────────────
    @Test
    void volunteerRole_isPermittedForSelfRegistration() {
        AuthService auth = authService("reg-vol.db");

        AuthService.RegisteredAccount account = auth.registerSelf(
                "Zara Volunteer", "zara_vol", "", "VolPass123!", "VOLUNTEER"
        );

        assertEquals(UserRole.VOLUNTEER, account.user().role());
        GreetingService.Greeting g = GreetingService.greet(account.user());
        assertEquals("Assalam-o-Alaikum, Zara Volunteer!", g.greeting());
    }

    // ── 9. Null/omitted role defaults to RESIDENT ────────────────────────────
    @Test
    void nullRole_defaultsToResident() {
        AuthService auth = authService("reg-null-role.db");

        AuthService.RegisteredAccount account = auth.registerSelf(
                "Default User", "default_user1", "", "Password1!", null
        );

        assertEquals(UserRole.RESIDENT, account.user().role());
    }

    // ── 10. Greeting name is derived from username when displayName is absent ─
    @Test
    void greetingUsesCleanUsernameWhenNoDisplayName() {
        String name = GreetingService.displayNameFor("ali_hassan", "");
        assertEquals("Ali Hassan", name);

        // With underscore and trailing digit
        String name2 = GreetingService.displayNameFor("user123", "");
        assertFalse(name2.isBlank());
    }
}
