package com.rahatrelay.service;

import com.rahatrelay.model.Resource;

public record ResourceRecommendation(Resource resource, int matchScore, String reason) {
}
