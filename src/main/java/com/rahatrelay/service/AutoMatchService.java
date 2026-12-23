package com.rahatrelay.service;

import com.rahatrelay.model.NeedType;
import com.rahatrelay.model.Resource;
import com.rahatrelay.model.ResourceType;
import com.rahatrelay.model.RescueRequest;

import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

/** Ranks available resources by need fit first and area match second. */
public class AutoMatchService {
    public Optional<ResourceRecommendation> recommend(RescueRequest request, List<Resource> resources) {
        return resources.stream()
                .filter(Resource::available)
                .map(resource -> recommendation(request, resource))
                .max(Comparator.comparingInt(ResourceRecommendation::matchScore)
                        .thenComparing(r -> r.resource().id(), Comparator.reverseOrder()));
    }

    private ResourceRecommendation recommendation(RescueRequest request, Resource resource) {
        int needFit = needFit(request.need(), resource.type());
        int areaFit = request.area().trim().equalsIgnoreCase(resource.area().trim()) ? 20 : 0;
        int score = needFit + areaFit;
        String reason = areaFit > 0
                ? "Best available fit for " + request.need().name().toLowerCase(Locale.ROOT)
                    + " in " + resource.area() + "."
                : "Best available fit for " + request.need().name().toLowerCase(Locale.ROOT)
                    + "; no available resource is in " + request.area() + ".";
        return new ResourceRecommendation(resource, score, reason);
    }

    private int needFit(NeedType need, ResourceType type) {
        return switch (need) {
            case MEDICAL -> switch (type) {
                case MEDICAL_TEAM -> 100;
                case BOAT -> 65;
                case VEHICLE -> 55;
                case VOLUNTEER_TEAM -> 45;
            };
            case RESCUE -> switch (type) {
                case BOAT -> 100;
                case VEHICLE -> 75;
                case VOLUNTEER_TEAM -> 65;
                case MEDICAL_TEAM -> 50;
            };
            case FOOD -> switch (type) {
                case VEHICLE -> 100;
                case VOLUNTEER_TEAM -> 80;
                case BOAT -> 65;
                case MEDICAL_TEAM -> 35;
            };
            case SHELTER -> switch (type) {
                case VOLUNTEER_TEAM -> 100;
                case VEHICLE -> 85;
                case BOAT -> 70;
                case MEDICAL_TEAM -> 40;
            };
        };
    }
}
