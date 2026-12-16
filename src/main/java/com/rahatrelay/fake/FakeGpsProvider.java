package com.rahatrelay.fake;

import com.rahatrelay.service.GpsProvider;

/** Returns a fixed/manual location for tests. */
public class FakeGpsProvider implements GpsProvider {
    private String location;

    public FakeGpsProvider(String location) {
        this.location = location;
    }

    @Override
    public String currentLocation() { return location; }

    public void setLocation(String location) { this.location = location; }
}
