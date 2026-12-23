package com.rahatrelay.service;

import com.rahatrelay.model.NeedType;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** Parses the local demo's compact SMS/USSD request format without a telecom provider. */
public class SmsBridgeParser {
    public ParsedSmsRequest parse(String message) {
        if (message == null || message.codePointCount(0, message.length()) > 160) {
            throw new IllegalArgumentException("Message must be 160 characters or fewer.");
        }
        String[] parts = message.trim().split("#", -1);
        if (parts.length != 5 || !"RR".equalsIgnoreCase(parts[0].trim())) {
            throw new IllegalArgumentException("Use RR#ZONE#PEOPLE#FLAGS#NEED format.");
        }

        String zone = parts[1].trim().toUpperCase(Locale.ROOT);
        if (!zone.matches("[A-Z0-9][A-Z0-9 _-]{1,39}")) {
            throw new IllegalArgumentException("Zone must be 2-40 letters, numbers, spaces, '_' or '-'.");
        }
        int householdSize;
        try {
            householdSize = Integer.parseInt(parts[2].trim());
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("People count must be a number from 1 to 30.");
        }
        if (householdSize < 1 || householdSize > 30) {
            throw new IllegalArgumentException("People count must be a number from 1 to 30.");
        }

        Set<String> flags = new HashSet<>();
        String flagField = parts[3].trim();
        if (!flagField.isEmpty()) {
            for (String rawFlag : flagField.split(",", -1)) {
                String flag = rawFlag.trim().toUpperCase(Locale.ROOT);
                if (!Set.of("MED", "KID", "ELDERLY", "TRAPPED", "URGENT").contains(flag)) {
                    throw new IllegalArgumentException("Unknown flag: " + flag);
                }
                if (!flags.add(flag)) {
                    throw new IllegalArgumentException("Duplicate flag: " + flag);
                }
            }
        }

        String needCode = parts[4].trim().toUpperCase(Locale.ROOT);
        NeedType need = switch (needCode) {
            case "NEED_WATER", "NEED_RESCUE" -> NeedType.RESCUE;
            case "NEED_MEDICAL" -> NeedType.MEDICAL;
            case "NEED_FOOD" -> NeedType.FOOD;
            case "NEED_SHELTER" -> NeedType.SHELTER;
            default -> throw new IllegalArgumentException(
                    "Need must be NEED_WATER, NEED_RESCUE, NEED_MEDICAL, NEED_FOOD or NEED_SHELTER.");
        };

        StringBuilder notes = new StringBuilder("SMS bridge: ").append(needCode);
        if (flags.contains("TRAPPED")) notes.append("; TRAPPED");
        if (flags.contains("URGENT")) notes.append("; URGENT");
        return new ParsedSmsRequest(zone, zone, householdSize, need,
                flags.contains("MED"), flags.contains("KID"), flags.contains("ELDERLY"), notes.toString());
    }
}
