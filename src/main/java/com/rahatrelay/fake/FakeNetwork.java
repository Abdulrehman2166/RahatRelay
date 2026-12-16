package com.rahatrelay.fake;

import com.rahatrelay.service.NetworkStatus;

/** Test network switch. */
public class FakeNetwork implements NetworkStatus {
    private boolean online;

    public FakeNetwork(boolean online) {
        this.online = online;
    }

    @Override
    public boolean isOnline() { return online; }

    @Override
    public void setOnline(boolean online) { this.online = online; }
}
