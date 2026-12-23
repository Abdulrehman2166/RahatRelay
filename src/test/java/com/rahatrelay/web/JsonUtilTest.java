package com.rahatrelay.web;

import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class JsonUtilTest {
    @Test
    void parsesEscapedBackslashesQuotesAndUnicodeCorrectly() {
        String json = "{\"path\":\"C:\\\\temp\\\\\",\"literal\":\"\\\\n\",\"quote\":\"a\\\"b\",\"note\":\"line1\\nline2\",\"num\":42,\"flag\":true,\"empty\":null}";
        Map<String, Object> parsed = JsonUtil.parseFlatObject(json);

        assertEquals("C:\\temp\\", parsed.get("path"));
        assertEquals("\\n", parsed.get("literal"));
        assertEquals("a\"b", parsed.get("quote"));
        assertEquals("line1\nline2", parsed.get("note"));
        assertEquals(42L, parsed.get("num"));
        assertEquals(Boolean.TRUE, parsed.get("flag"));
        assertNull(parsed.get("empty"));
    }
}
