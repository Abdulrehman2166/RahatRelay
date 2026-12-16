package com.rahatrelay.generic;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ResultTest {
    @Test
    void okAndFail() {
        Result<Integer> ok = Result.ok(5);
        assertTrue(ok.isOk());
        assertEquals(5, ok.value());
        Result<Integer> fail = Result.fail("bad");
        assertFalse(fail.isOk());
        assertEquals("bad", fail.error());
    }
}
