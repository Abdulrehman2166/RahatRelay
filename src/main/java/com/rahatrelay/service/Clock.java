package com.rahatrelay.service;

import java.time.Instant;

/** Abstraction over time so tests can control it. */
public interface Clock {
    Instant now();
}
