package com.rahatrelay.service;

import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class GreetingServiceTest {
    @Test
    void greetingCallsUserByTheirDisplayNameWithRoleSpecificGuidance() {
        User user = new User("ayesha_k", UserRole.RESIDENT, "salt", "hash",
                com.rahatrelay.model.AccountStatus.ACTIVE, "demo-org", "demo-district", 0, "Ayesha Khan");
        GreetingService.Greeting greeting = GreetingService.greet(user);
        assertEquals("Ayesha Khan", greeting.name());
        assertEquals("Assalam-o-Alaikum, Ayesha Khan!", greeting.greeting());
        assertEquals("السلام علیکم، Ayesha Khan!", greeting.urduGreeting());
        assertTrue(greeting.subtitle().contains("home repairs"));
        assertTrue(greeting.urduSubtitle().contains("امداد"));
        assertEquals("Ayesha Khan", greeting.toMap().get("displayName"));
    }

    @Test
    void fallsBackToCleanHumanNameDerivedFromUsername() {
        assertEquals("Bilal Ahmed", GreetingService.displayNameFor("bilal_ahmed12", ""));
        assertEquals("Coord", GreetingService.displayNameFor("coord", null));
        assertEquals("Ayesha", GreetingService.displayNameFor("anything", "Ayesha"));
    }

    @Test
    void roleSubtitlesAndNameValidation() {
        assertTrue(GreetingService.greet(new User("prov", UserRole.PROVIDER, "s", "h")).subtitle().contains("provider desk"));
        assertTrue(GreetingService.greet(new User("admin", UserRole.ADMIN, "s", "h")).subtitle().contains("Administrator"));
        assertEquals("Sara Malik", GreetingService.requireName("  Sara   Malik "));
        assertThrows(IllegalArgumentException.class, () -> GreetingService.requireName("A"));
        assertThrows(IllegalArgumentException.class, () -> GreetingService.requireName("<script>"));
    }
}
