package com.rahatrelay.service;

import com.rahatrelay.model.NeedType;

public record ParsedSmsRequest(String location, String area, int householdSize, NeedType need,
                               boolean medical, boolean children, boolean elderly, String notes) {
}
