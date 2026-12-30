package com.rahatrelay.service;

import com.rahatrelay.model.User;
import com.rahatrelay.model.UserRole;

import java.util.Locale;
import java.util.Map;

/**
 * Turns a signed-in account into a warm, role-aware greeting that calls the person by name.
 * Pure logic: no DB, no clock, easy to explain in a minute.
 */
public final class GreetingService {
    private GreetingService() {}

    public record Greeting(
            String name,
            String greeting,
            String urduGreeting,
            String subtitle,
            String urduSubtitle,
            UserRole role
    ) {
        public Map<String, Object> toMap() {
            return Map.of(
                    "displayName", name,
                    "greeting", greeting,
                    "urduGreeting", urduGreeting,
                    "subtitle", subtitle,
                    "urduSubtitle", urduSubtitle,
                    "role", role.name()
            );
        }
    }

    /** Validates a user-supplied display name (2-60 chars, not control characters). */
    public static String requireName(String raw) {
        String name = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
        if (name.length() < 2 || name.length() > 60) {
            throw new IllegalArgumentException("Name must be between 2 and 60 characters.");
        }
        for (int i = 0; i < name.length(); i++) {
            char ch = name.charAt(i);
            if (Character.isISOControl(ch) || ch == '<' || ch == '>' || ch == '"') {
                throw new IllegalArgumentException("Name contains unsupported characters.");
            }
        }
        return name;
    }

    public static Greeting greet(User user) {
        if (user == null) throw new IllegalArgumentException("User is required");
        String name = displayNameFor(user.username(), user.displayName());
        String subtitle = subtitleFor(user.role());
        String urduSubtitle = urduSubtitleFor(user.role());
        return new Greeting(
                name,
                "Assalam-o-Alaikum, " + name + "!",
                "السلام علیکم، " + name + "!",
                subtitle,
                urduSubtitle,
                user.role()
        );
    }

    /** Falls back to a clean human name derived from the username when no profile name is set. */
    public static String displayNameFor(String username, String displayName) {
        if (displayName != null && !displayName.isBlank()) {
            String cleaned = displayName.trim().replaceAll("\\s+", " ");
            if (!cleaned.isEmpty()) return cleaned;
        }
        String raw = username == null ? "Guest" : username.replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
        if (raw.isEmpty()) return "Friend";
        StringBuilder out = new StringBuilder();
        for (String part : raw.split("\\s+")) {
            String clean = part.replaceAll("[0-9]+$", "");
            if (clean.isEmpty()) clean = part;
            if (out.length() > 0) out.append(' ');
            out.append(Character.toUpperCase(clean.charAt(0))).append(clean.substring(1).toLowerCase(Locale.ROOT));
        }
        return out.toString();
    }

    private static String subtitleFor(UserRole role) {
        if (role == null) return "How can I help you today?";
        return switch (role) {
            case RESIDENT -> "Tell me what you need — home repairs, a trusted local provider, or flood relief.";
            case PROVIDER -> "Your provider desk is ready — publish services and manage incoming bookings.";
            case COORDINATOR -> "Your command desk is live — triage requests, dispatch teams and check the field.";
            case VOLUNTEER -> "Ready to help — review open assignments and relief runs in your area.";
            case DONOR -> "Thank you for giving — track donations and see where supplies are needed.";
            case SHELTER_MANAGER -> "Shelter view — claim available supplies and keep families safe.";
            case AUDITOR -> "Audit view — verify the ledger and review every logged action.";
            case ADMIN, AGENCY_ADMIN, SUPER_ADMIN -> "Administrator desk — approve providers, oversee relief and manage access.";
        };
    }

    private static String urduSubtitleFor(UserRole role) {
        if (role == null) return "آج میں آپ کی کیا مدد کر سکتا ہوں؟";
        return switch (role) {
            case RESIDENT -> "گھر کی مرمت، مقامی سروس فراہم کنندہ یا سیلاب کی امداد — بتائیے آپ کو کیا چاہیے؟";
            case PROVIDER -> "آپ کا فراہم کنندہ پورٹل تیار ہے — اپنی خدمات شائع کریں اور بکنگ سنبھالیں۔";
            case COORDINATOR -> "کمانڈ ڈیسک فعال ہے — درخواستیں دیکھیں، ٹیمیں بھیجیں اور صورتحال چیک کریں۔";
            case VOLUNTEER -> "مدد کے لیے تیار — اپنے علاقے کی درخواستیں اور ریلیف کام دیکھیں۔";
            case DONOR -> "آپ کے تعاون کا شکریہ — عطیات اور ضرورتوں کو ٹریک کریں۔";
            case SHELTER_MANAGER -> "پناہ گاہ کا ڈیسک — دستیاب سامان حاصل کریں اور خاندانوں کو محفوظ رکھیں۔";
            case AUDITOR -> "آڈٹ ویو — لیجر کی تصدیق کریں اور تمام لاگ شدہ اقدامات دیکھیں۔";
            case ADMIN, AGENCY_ADMIN, SUPER_ADMIN -> "ایڈمن ڈیسک — فراہم کنندگان کی منظوری، امداد اور رسائی کا انتظام کریں۔";
        };
    }
}
