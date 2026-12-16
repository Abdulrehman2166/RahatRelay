package com.rahatrelay.simulation;

import com.rahatrelay.concurrent.ThreadSupervisor;

/** Small helper to start named background threads for demos. */
public class ThreadSupervisorDemo {
    private final ThreadSupervisor supervisor = new ThreadSupervisor();
    public ThreadSupervisor supervisor() { return supervisor; }
}
