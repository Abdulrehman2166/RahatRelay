package com.rahatrelay.model;

public enum Permission {
    REQUESTS_READ("requests.read"),
    REQUESTS_CREATE("requests.create"),
    REQUESTS_ASSIGN("requests.assign"),
    REQUESTS_UPDATE_STATUS("requests.update_status"),
    RESOURCES_READ("resources.read"),
    RESOURCES_MANAGE("resources.manage"),
    DONATIONS_READ("donations.read"),
    DONATIONS_CREATE("donations.create"),
    DONATIONS_MANAGE("donations.manage"),
    DONATIONS_CLAIM("donations.claim"),
    AUDIT_READ("audit.read"),
    AUDIT_VERIFY("audit.verify"),
    USERS_MANAGE("users.manage"),
    INVITATIONS_MANAGE("invitations.manage"),
    SHELTERS_READ("shelters.read"),
    SHELTERS_MANAGE("shelters.manage"),
    PROFILE_READ("profile.read"),
    PROFILE_UPDATE("profile.update"),
    VOLUNTEER_AVAILABILITY_UPDATE("volunteer.availability.update"),
    VOLUNTEER_RUNS_READ("volunteer.runs.read"),
    VOLUNTEER_RUNS_UPDATE("volunteer.runs.update"),
    REPORTS_READ("reports.read"),
    TENANTS_MANAGE("tenants.manage"),
    SYSTEM_DEMO("system.demo"),
    DEMO_SURGE("demo.surge"),
    LISTINGS_CREATE("listings.create"),
    LISTINGS_APPROVE("listings.approve"),
    HOME_REQUESTS_MANAGE("home.requests.manage");

    private final String code;

    Permission(String code) {
        this.code = code;
    }

    public String code() {
        return code;
    }
}
