package com.rahatrelay.service;

import com.rahatrelay.model.NeedType;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class SmsBridgeParserTest {
    private final SmsBridgeParser parser = new SmsBridgeParser();

    @Test
    void parsesSamplePayloadIntoNormalRequestFields() {
        ParsedSmsRequest parsed = parser.parse("RR#GULSHAN#5#MED,KID#NEED_WATER");

        assertEquals("GULSHAN", parsed.location());
        assertEquals("GULSHAN", parsed.area());
        assertEquals(5, parsed.householdSize());
        assertEquals(NeedType.RESCUE, parsed.need());
        assertTrue(parsed.medical());
        assertTrue(parsed.children());
        assertFalse(parsed.elderly());
    }

    @Test
    void rejectsMalformedMessagesAndUnknownFlags() {
        assertThrows(IllegalArgumentException.class, () -> parser.parse("RR#GULSHAN#0#MED#NEED_WATER"));
        assertThrows(IllegalArgumentException.class, () -> parser.parse("RR#GULSHAN#5#MED,BOAT#NEED_WATER"));
        assertThrows(IllegalArgumentException.class, () -> parser.parse("RR#GULSHAN#5#MED#UNKNOWN"));
    }

    @Test
    void enforcesSmsLengthLimit() {
        assertThrows(IllegalArgumentException.class, () ->
                parser.parse("RR#GULSHAN#5##NEED_WATER " + "X".repeat(160)));
    }
}
