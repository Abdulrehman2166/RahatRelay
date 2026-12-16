package com.rahatrelay.service;

/** Abstraction over connectivity so offline mode can be tested. */
public interface NetworkStatus {
    boolean isOnline();
    void setOnline(boolean online);
}
