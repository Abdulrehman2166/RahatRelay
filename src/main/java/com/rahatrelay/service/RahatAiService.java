package com.rahatrelay.service;

import com.rahatrelay.model.*;
import com.rahatrelay.repository.SqliteAuditRepository;
import com.rahatrelay.repository.SqliteDonationRepository;
import com.rahatrelay.repository.SqliteResourceRepository;
import com.rahatrelay.web.JsonUtil;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Hybrid Conversational AI Companion ("Rahat AI"):
 * <ul>
 *   <li><strong>Tier 1 (Online LLM):</strong> Uses optional {@code GEMINI_API_KEY} or {@code OPENAI_API_KEY} with strict 6s timeout.</li>
 *   <li><strong>Tier 2 (Offline Deterministic Engine):</strong> Automatically activates when keys are missing, network fails, or LLM times out.</li>
 * </ul>
 * Supports bilingual intake in English, Urdu script, and Roman Urdu plus live DB-grounded Coordinator Copilot answers.
 */
public class RahatAiService {

    public static final String MODE_RESIDENT = "resident_intake";
    public static final String MODE_COPILOT = "coordinator_copilot";
    public static final String ENGINE_LLM = "llm";
    public static final String ENGINE_OFFLINE = "offline-fallback";

    private static final Duration LLM_TIMEOUT = Duration.ofSeconds(6);
    private static final Pattern URDU_SCRIPT_RE = Pattern.compile("[\\u0600-\\u06FF]");
    private static final Pattern ROMAN_URDU_RE = Pattern.compile(
            "\\b(paani|pani|madad|bachao|bacha|bachay|bachon|bache|ammi|ami|abbu|abu|baba|dada|dadi|nana|nani|walid|walida|"
                    + "bimar|beemar|dawai|dawa|mariz|mareez|khanay|khana|khane|roti|ration|rashan|log|afraad|afrad|aadmi|bande|"
                    + "ghar|chhat|chat|doob|doobay|phans|phas|phanse|phansi|ghus|bhar|behta|zyada|jaldi|foran|fori|"
                    + "meharbani|shukriya|mera|meri|hamaray|hamare|ham|hum|kahan|kitne|kitnay|bhai|behen|chahiye|zaroorat|zarurat|"
                    + "hspatal|haspatal|zakhmi|bukhar|khoon|khun|kashti|ilaqa|mohalla|basti|gali|pul|masjid|nahar|nehar|"
                    + "tapak|tipta|nalka|nal|bijli|changari|taar|geyser|pankha|deewar|darar|kharcha|"
                    + "hai|hain|gaya|gayi|karo|karein|batao|mein|main|aur|se|par|pe|ke|ki|ka)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Map<String, Integer> WORD_NUMBERS = new LinkedHashMap<>();
    static {
        WORD_NUMBERS.put("one", 1); WORD_NUMBERS.put("ek", 1); WORD_NUMBERS.put("aik", 1); WORD_NUMBERS.put("ایک", 1);
        WORD_NUMBERS.put("two", 2); WORD_NUMBERS.put("do", 2); WORD_NUMBERS.put("دو", 2);
        WORD_NUMBERS.put("three", 3); WORD_NUMBERS.put("teen", 3); WORD_NUMBERS.put("تین", 3);
        WORD_NUMBERS.put("four", 4); WORD_NUMBERS.put("char", 4); WORD_NUMBERS.put("chaar", 4); WORD_NUMBERS.put("چار", 4);
        WORD_NUMBERS.put("five", 5); WORD_NUMBERS.put("paanch", 5); WORD_NUMBERS.put("panch", 5); WORD_NUMBERS.put("پانچ", 5);
        WORD_NUMBERS.put("six", 6); WORD_NUMBERS.put("chhe", 6); WORD_NUMBERS.put("che", 6); WORD_NUMBERS.put("chay", 6); WORD_NUMBERS.put("چھ", 6);
        WORD_NUMBERS.put("seven", 7); WORD_NUMBERS.put("saat", 7); WORD_NUMBERS.put("sat", 7); WORD_NUMBERS.put("سات", 7);
        WORD_NUMBERS.put("eight", 8); WORD_NUMBERS.put("aath", 8); WORD_NUMBERS.put("ath", 8); WORD_NUMBERS.put("آٹھ", 8);
        WORD_NUMBERS.put("nine", 9); WORD_NUMBERS.put("nau", 9); WORD_NUMBERS.put("نو", 9);
        WORD_NUMBERS.put("ten", 10); WORD_NUMBERS.put("das", 10); WORD_NUMBERS.put("دس", 10);
        WORD_NUMBERS.put("eleven", 11); WORD_NUMBERS.put("gyarah", 11); WORD_NUMBERS.put("گیارہ", 11);
        WORD_NUMBERS.put("twelve", 12); WORD_NUMBERS.put("barah", 12); WORD_NUMBERS.put("بارہ", 12);
        WORD_NUMBERS.put("fifteen", 15); WORD_NUMBERS.put("pandrah", 15); WORD_NUMBERS.put("پندرہ", 15);
        WORD_NUMBERS.put("twenty", 20); WORD_NUMBERS.put("bees", 20); WORD_NUMBERS.put("بیس", 20);
        WORD_NUMBERS.put("thirty", 30); WORD_NUMBERS.put("tees", 30); WORD_NUMBERS.put("تیس", 30);
    }

    @FunctionalInterface
    public interface LlmGateway {
        /** Calls external LLM with system + user JSON prompt and returns raw JSON text from model, or null on failure. */
        String completeJson(String systemPrompt, String userPayloadJson) throws Exception;
    }

    public record ChatRequest(
            String mode,
            String language,
            String message,
            List<Map<String, Object>> conversationHistory,
            Map<String, Object> currentSlots
    ) {}

    public record ChatResponse(
            String reply,
            String language,
            Map<String, Object> extractedSlots,
            List<String> missingSlots,
            boolean readyToSubmit,
            String suggestedAction,
            String engineUsed,
            Map<String, Object> dataReferences,
            String safetyLevel,
            Map<String, Object> solutionPlan,
            List<Map<String, Object>> suggestedServices
    ) {}

    private final RequestService requestService;
    private final SqliteResourceRepository resourceRepo;
    private final SqliteDonationRepository donationRepo;
    private final SqliteAuditRepository auditRepo;
    private final FloodRoutingService routingService;
    private final ExpiryService expiryService;
    private final TriageService triageService;
    private final Clock clock;
    private final LlmGateway llmGateway;
    private final boolean llmConfigured;
    private final Supplier<List<ServiceListing>> approvedListings;
    private final HomeAdvisorService homeAdvisor = new HomeAdvisorService();

    public RahatAiService(
            RequestService requestService,
            SqliteResourceRepository resourceRepo,
            SqliteDonationRepository donationRepo,
            SqliteAuditRepository auditRepo,
            FloodRoutingService routingService,
            ExpiryService expiryService,
            TriageService triageService,
            Clock clock
    ) {
        this(requestService, resourceRepo, donationRepo, auditRepo, routingService, expiryService, triageService,
                clock, envKey("GEMINI_API_KEY"), envKey("OPENAI_API_KEY"));
    }

    public RahatAiService(
            RequestService requestService,
            SqliteResourceRepository resourceRepo,
            SqliteDonationRepository donationRepo,
            SqliteAuditRepository auditRepo,
            FloodRoutingService routingService,
            ExpiryService expiryService,
            TriageService triageService,
            Clock clock,
            String geminiKey,
            String openAiKey
    ) {
        this(requestService, resourceRepo, donationRepo, auditRepo, routingService, expiryService, triageService,
                clock, createDefaultGateway(geminiKey, openAiKey),
                !isBlank(geminiKey) || !isBlank(openAiKey));
    }

    public RahatAiService(
            RequestService requestService,
            SqliteResourceRepository resourceRepo,
            SqliteDonationRepository donationRepo,
            SqliteAuditRepository auditRepo,
            FloodRoutingService routingService,
            ExpiryService expiryService,
            TriageService triageService,
            Clock clock,
            LlmGateway customGateway,
            boolean llmConfigured
    ) {
        this(requestService, resourceRepo, donationRepo, auditRepo, routingService, expiryService,
                triageService, clock, customGateway, llmConfigured, List::of);
    }

    /** Env-configured hybrid engine with live Suggested Services supplier. */
    public RahatAiService(
            RequestService requestService,
            SqliteResourceRepository resourceRepo,
            SqliteDonationRepository donationRepo,
            SqliteAuditRepository auditRepo,
            FloodRoutingService routingService,
            ExpiryService expiryService,
            TriageService triageService,
            Clock clock,
            Supplier<List<ServiceListing>> approvedListings
    ) {
        this(requestService, resourceRepo, donationRepo, auditRepo, routingService, expiryService,
                triageService, clock, createDefaultGateway(envKey("GEMINI_API_KEY"), envKey("OPENAI_API_KEY")),
                !isBlank(envKey("GEMINI_API_KEY")) || !isBlank(envKey("OPENAI_API_KEY")), approvedListings);
    }

    /** Supply of live APPROVED provider listings used for Suggested Services inside AI replies. */
    public RahatAiService(
            RequestService requestService,
            SqliteResourceRepository resourceRepo,
            SqliteDonationRepository donationRepo,
            SqliteAuditRepository auditRepo,
            FloodRoutingService routingService,
            ExpiryService expiryService,
            TriageService triageService,
            Clock clock,
            LlmGateway customGateway,
            boolean llmConfigured,
            Supplier<List<ServiceListing>> approvedListings
    ) {
        this.requestService = Objects.requireNonNull(requestService);
        this.resourceRepo = Objects.requireNonNull(resourceRepo);
        this.donationRepo = Objects.requireNonNull(donationRepo);
        this.auditRepo = Objects.requireNonNull(auditRepo);
        this.routingService = Objects.requireNonNull(routingService);
        this.expiryService = Objects.requireNonNull(expiryService);
        this.triageService = triageService != null ? triageService : new TriageService();
        this.clock = clock != null ? clock : Instant::now;
        this.llmGateway = customGateway;
        this.llmConfigured = llmConfigured && customGateway != null;
        this.approvedListings = approvedListings != null ? approvedListings : List::of;
    }

    private List<ServiceListing> liveApprovedListings() {
        try {
            List<ServiceListing> rows = approvedListings.get();
            return rows == null ? List.of() : rows;
        } catch (Exception ignored) {
            return List.of();
        }
    }

    public ChatResponse chat(ChatRequest req) {
        String mode = MODE_COPILOT.equalsIgnoreCase(str(req.mode())) ? MODE_COPILOT : MODE_RESIDENT;
        String message = normalizeArabicDigits(str(req.message()).trim());
        String language = resolveLanguage(req.language(), message);

        if (MODE_COPILOT.equals(mode)) {
            return handleCopilot(message, language, req.conversationHistory());
        }
        return handleResidentIntake(message, language, req.conversationHistory(), req.currentSlots());
    }

    // -------------------- Tier 1 + Tier 2 Orchestration --------------------

    private ChatResponse handleResidentIntake(
            String message,
            String language,
            List<Map<String, Object>> history,
            Map<String, Object> currentSlots
    ) {
        List<ServiceListing> live = liveApprovedListings();
        if ((currentSlots == null || currentSlots.isEmpty()) && isPureHomeRepairQuery(message)) {
            return buildHomeHelpChatResponse(message, language, live);
        }

        Map<String, Object> deterministicSlots = extractIntakeSlots(message, currentSlots);
        List<String> deterministicMissing = computeMissingSlots(deterministicSlots);
        boolean deterministicReady = deterministicMissing.isEmpty();
        Map<String, Object> rescuePlan = buildRescuePlan(language, deterministicSlots, deterministicMissing);
        List<Map<String, Object>> rescueSuggestions = suggestServices(null, live);
        final String safety = "CALL_PROFESSIONAL";

        if (llmConfigured && !message.isBlank()) {
            try {
                Map<String, Object> promptInput = new LinkedHashMap<>();
                promptInput.put("mode", MODE_RESIDENT);
                promptInput.put("detectedLanguage", language);
                promptInput.put("message", message);
                promptInput.put("currentSlots", deterministicSlots);
                promptInput.put("history", history == null ? List.of() : history);

                String raw = llmGateway.completeJson(residentSystemPrompt(language), JsonUtil.obj(promptInput));
                Map<String, Object> llmJson = parseJsonSafely(raw);
                if (llmJson != null && !isBlank(str(llmJson.get("reply")))) {
                    Map<String, Object> llmSlotsRaw = asMap(llmJson.get("extractedSlots"));
                    Map<String, Object> mergedSlots = mergeLlmSlots(deterministicSlots, llmSlotsRaw);
                    List<String> missing = computeMissingSlots(mergedSlots);
                    boolean ready = missing.isEmpty();
                    String langOut = resolveLanguage(str(llmJson.get("language")), str(llmJson.get("reply")));
                    if (isBlank(str(llmJson.get("language")))) langOut = language;
                    Map<String, Object> dataRefs = buildTriageReference(mergedSlots);
                    return new ChatResponse(
                            str(llmJson.get("reply")).trim(),
                            langOut,
                            mergedSlots,
                            missing,
                            ready,
                            ready ? "confirm_submit" : "ask_followup",
                            ENGINE_LLM,
                            dataRefs,
                            safety,
                            buildRescuePlan(langOut, mergedSlots, missing),
                            rescueSuggestions
                    );
                }
            } catch (Exception ignored) {
                // Automatic seamless fallback to Tier 2 offline engine
            }
        }

        String reply = buildOfflineIntakeReply(language, deterministicSlots, deterministicMissing, message);
        Map<String, Object> dataRefs = buildTriageReference(deterministicSlots);
        return new ChatResponse(
                reply,
                language,
                deterministicSlots,
                deterministicMissing,
                deterministicReady,
                deterministicReady ? "confirm_submit" : "ask_followup",
                ENGINE_OFFLINE,
                dataRefs,
                safety,
                rescuePlan,
                rescueSuggestions
        );
    }

    private ChatResponse handleCopilot(
            String message,
            String language,
            List<Map<String, Object>> history
    ) {
        Map<String, Object> snapshot = buildLiveOpsSnapshot();

        if (llmConfigured && !message.isBlank()) {
            try {
                Map<String, Object> promptInput = new LinkedHashMap<>();
                promptInput.put("mode", MODE_COPILOT);
                promptInput.put("detectedLanguage", language);
                promptInput.put("question", message);
                promptInput.put("liveDatabaseSnapshot", snapshot);
                promptInput.put("history", history == null ? List.of() : history);

                String raw = llmGateway.completeJson(copilotSystemPrompt(language), JsonUtil.obj(promptInput));
                Map<String, Object> llmJson = parseJsonSafely(raw);
                if (llmJson != null && !isBlank(str(llmJson.get("reply")))) {
                    String suggested = str(llmJson.get("suggestedAction"));
                    if (isBlank(suggested)) suggested = inferCopilotAction(message);
                    return new ChatResponse(
                            str(llmJson.get("reply")).trim(),
                            language,
                            Map.of(),
                            List.of(),
                            false,
                            suggested,
                            ENGINE_LLM,
                            snapshot,
                            null,
                            null,
                            List.of()
                    );
                }
            } catch (Exception ignored) {
                // Automatic seamless fallback to Tier 2 offline copilot
            }
        }

        String suggestedAction = inferCopilotAction(message);
        String reply = buildOfflineCopilotReply(message, language, snapshot);
        return new ChatResponse(
                reply,
                language,
                Map.of(),
                List.of(),
                false,
                suggestedAction,
                ENGINE_OFFLINE,
                snapshot,
                null,
                null,
                List.of()
        );
    }

    // -------------------- Bilingual NLP Extraction (EN / UR / Roman UR) --------------------

    public static String resolveLanguage(String requested, String text) {
        String req = str(requested).trim().toLowerCase(Locale.ROOT);
        if (req.equals("en") || req.equals("ur") || req.equals("roman-ur")) {
            return req;
        }
        String sample = str(text);
        if (URDU_SCRIPT_RE.matcher(sample).find()) {
            return "ur";
        }
        if (ROMAN_URDU_RE.matcher(sample).find()) {
            return "roman-ur";
        }
        return "en";
    }

    public static Map<String, Object> extractIntakeSlots(String message, Map<String, Object> currentSlots) {
        Map<String, Object> slots = new LinkedHashMap<>();
        slots.put("sector", normalizeSectorOrNull(currentSlots != null ? currentSlots.get("sector") : null));
        slots.put("landmark", cleanTextOrNull(currentSlots != null ? currentSlots.get("landmark") : null, 80));
        slots.put("householdSize", parseValidIntOrNull(currentSlots != null ? currentSlots.get("householdSize") : null));
        slots.put("needType", normalizeNeedOrNull(currentSlots != null ? currentSlots.get("needType") : null));
        slots.put("medicalFlag", toBool(currentSlots != null ? currentSlots.get("medicalFlag") : null));
        slots.put("childrenFlag", toBool(currentSlots != null ? currentSlots.get("childrenFlag") : null));
        slots.put("elderlyFlag", toBool(currentSlots != null ? currentSlots.get("elderlyFlag") : null));
        slots.put("notes", str(currentSlots != null ? currentSlots.get("notes") : "").trim());

        String text = normalizeArabicDigits(str(message).trim());
        if (text.isEmpty()) return slots;
        String lower = text.toLowerCase(Locale.ROOT);

        // 1. Sector detection (EN + Urdu script + Roman Urdu + known landmarks)
        String detectedSector = detectSector(lower, text);
        if (detectedSector != null) slots.put("sector", detectedSector);

        // 2. Household size detection (digits + EN/Roman-Urdu words near count nouns)
        Integer detectedSize = detectHouseholdSize(lower, text);
        if (detectedSize != null) slots.put("householdSize", detectedSize);

        // 3. Vulnerability flags (cumulative across turns)
        boolean medicalNow = Pattern.compile(
                "(\\b(medical|medicine|doctor|hospital|ambulance|injured|hurt|pregnant|bleeding|sick|insulin|fever|dialysis|oxygen|first aid|"
                        + "bimar|beemar|dawai|dawa|zakhmi|mariz|mareez|tabiyat|khun|khoon|hamila|bukhar|ilaaj|hspatal)\\b"
                        + "|بیمار|دوا|دوائی|طبی|ہسپتال|ڈاکٹر|زخمی|حاملہ|خون|بخار)"
        ).matcher(lower).find();
        boolean childrenNow = Pattern.compile(
                "(\\b(child|children|kid|kids|baby|babies|infant|toddler|newborn|son|daughter|"
                        + "bacha|bachay|bachon|bache|bachi|munna|chotay)\\b"
                        + "|بچہ|بچے|بچوں|بچی)"
        ).matcher(lower).find();
        boolean elderlyNow = Pattern.compile(
                "(\\b(elder|elderly|older|senior|aged|grandmother|grandfather|grandma|grandpa|"
                        + "buzurg|boodha|boodhi|ammi|ami|abbu|abu|dada|dadi|nana|nani|walid|walida)\\b"
                        + "|بزرگ|بوڑھا|بوڑھی|والد|والدہ|امی|ابو|دادا|دادی|نانا|نانی)"
        ).matcher(lower).find();

        if (medicalNow) slots.put("medicalFlag", true);
        if (childrenNow) slots.put("childrenFlag", true);
        if (elderlyNow) slots.put("elderlyFlag", true);

        // 4. Need type detection (EN + Urdu + Roman Urdu)
        boolean drinkingWaterSignal = Pattern.compile(
                "(\\b(drinking water|clean water|water bottle|mineral water|peene ka pani|peene ka paani|saaf pani|saaf paani)\\b"
                        + "|پینے کا پانی|صاف پانی)"
        ).matcher(lower).find();
        boolean foodSignal = drinkingWaterSignal || Pattern.compile(
                "(\\b(food|ration|hungry|meal|bread|milk|clean water|supplies|packets|boxes|"
                        + "khana|khanay|khane|roti|bhook|bhookay|rashan|doodh)\\b"
                        + "|خوراک|کھانا|کھانے|راشن|روٹی|بھوک|دودھ)"
        ).matcher(lower).find();
        boolean strongRescueSignal = Pattern.compile(
                "(\\b(rescue|trapped|stuck|evacuat|boat|drown|roof|rooftop|water rising|flood|flooded|"
                        + "paani ghar|pani ghar|paani bhar|pani bhar|ghus|doob|doobay|phans|phas|phanse|phansi|chhat|chat|kashti|sailab|bachao)\\b"
                        + "|پانی بڑھ|پانی بھر|پانی گھر|سیلاب|ڈوب|پھنس|پھنسے|پھنسی|کشتی|ریسکیو|بچاؤ|چھت)"
        ).matcher(lower).find();
        // Bare "paani/pani/پانی" means floodwater only when no food/drinking context is present.
        boolean genericWaterSignal = !drinkingWaterSignal && !foodSignal
                && Pattern.compile("\\b(paani|pani)\\b|پانی").matcher(lower).find();
        boolean rescueSignal = strongRescueSignal || genericWaterSignal;
        boolean medicalNeedSignal = medicalNow && !strongRescueSignal;
        boolean shelterSignal = Pattern.compile(
                "(\\b(shelter|tent|camp|blanket|place to stay|homeless|panah|khaima|tambu|kambal|ghar gira|chhat nahi)\\b"
                        + "|پناہ|خیمہ|کیمپ|رہائش|کمبل)"
        ).matcher(lower).find();

        if (strongRescueSignal && Pattern.compile("\\b(ghus|doob|trapped|phans|phanse|phansi|chhat|roof|kashti|boat|flood|sailab|water rising)\\b|پانی بڑھ|پانی بھر|پانی گھر|پھنس|ڈوب|کشتی|سیلاب").matcher(lower).find()) {
            slots.put("needType", "RESCUE");
        } else if (medicalNeedSignal || (medicalNow && slots.get("needType") == null)) {
            slots.put("needType", "MEDICAL");
        } else if (rescueSignal) {
            slots.put("needType", "RESCUE");
        } else if (foodSignal) {
            slots.put("needType", "FOOD");
        } else if (shelterSignal) {
            slots.put("needType", "SHELTER");
        }

        // 5. Landmark detection
        String extractedLandmark = extractLandmark(text, slots);
        if (extractedLandmark != null) {
            slots.put("landmark", extractedLandmark);
        }

        // 6. Notes accumulation
        String existingNotes = str(slots.get("notes"));
        String updatedNotes = existingNotes.isEmpty() ? text : (existingNotes + "; " + text);
        if (updatedNotes.length() > 400) updatedNotes = updatedNotes.substring(0, 400);
        slots.put("notes", updatedNotes);

        return slots;
    }

    private static String detectSector(String lower, String original) {
        Matcher m = Pattern.compile("(?:sector|sec|ilaqa|block|سیکٹر)\\s*[-:]?\\s*([a-d]|1|2|3|4|اے|بی|سی|ڈی)", Pattern.CASE_INSENSITIVE).matcher(original);
        if (m.find()) {
            String token = m.group(1).toUpperCase(Locale.ROOT);
            return switch (token) {
                case "A", "1", "اے" -> "Sector A";
                case "B", "2", "بی" -> "Sector B";
                case "C", "3", "سی" -> "Sector C";
                case "D", "4", "ڈی" -> "Sector D";
                default -> null;
            };
        }
        if (Pattern.compile("\\b(canal|nehar|nahar|govt school|government school|sarkari school|riverbend|street 4|gali 4)\\b|نہر|سرکاری اسکول").matcher(lower).find()) return "Sector A";
        if (Pattern.compile("\\b(gulshan|market bridge|riverbank|pul|depot)\\b|گلشن|پل").matcher(lower).find()) return "Sector B";
        if (Pattern.compile("\\b(north market|bakery|highland|bus stand|adda|clinic lane)\\b|بیکری|بس اسٹینڈ").matcher(lower).find()) return "Sector C";
        if (Pattern.compile("\\b(mosque|masjid|school road|east park|drainage|pumping)\\b|مسجد").matcher(lower).find()) return "Sector D";
        return null;
    }

    private static boolean isPureHomeRepairQuery(String message) {
        String lower = str(message).toLowerCase(Locale.ROOT);
        if (lower.isBlank()) return false;
        boolean hasFloodWords = Pattern.compile(
                "(\\b(sector|flood|sailab|rescue|trapped|evacuat|boat|kashti|ration|rashan|tent|khaima|shelter|people|afraad|afrad|bimar|ammi|abbu)\\b"
                        + "|سیکٹر|سیلاب|کشتی|راشن|پناہ|خیمہ|افراد|لوگ|ریسکیو)"
        ).matcher(lower).find();
        if (hasFloodWords) return false;
        return Pattern.compile(
                "(\\b(tap|faucet|pipe|sink|drain|toilet|commode|flush|socket|switch|breaker|fuse|wiring|spark|changari|gas leak|gas ki bo|"
                        + "geyser|heater|fridge|ac|washing machine|wall crack|plaster|nal|nalka|tonti|tipta|tapak|bijli|pankha|deewar|darar|diy|pkr|repair)\\b"
                        + "|نل|ٹونٹی|پائپ|نالا|ساکٹ|سوئچ|بجلی|چنگاری|گیس|گیزر|فریج|دیوار|درار|ٹوائلٹ|ٹپک|مرمت)"
        ).matcher(lower).find();
    }

    private ChatResponse buildHomeHelpChatResponse(String message, String language, List<ServiceListing> live) {
        String advisorLang = "roman-ur".equals(language) ? HomeAdvisorService.LANG_ROMAN : language;
        HomeAdvisorService.Advice advice = homeAdvisor.advise(message, "AUTO", advisorLang);
        HomeAdvisorService.Estimate est = advice.estimate();
        List<Map<String, Object>> suggested = suggestServices(advice.category(), live);
        Map<String, Object> refs = advice.toMap(live.stream()
                .filter(l -> l.status() == ListingStatus.APPROVED)
                .toList());
        String outLang = HomeAdvisorService.LANG_UR.equals(advice.language()) ? "ur"
                : HomeAdvisorService.LANG_ROMAN.equals(advice.language()) ? "roman-ur" : "en";
        String safety = advice.diyAllowed() ? "DIY_SAFE" : "CALL_PROFESSIONAL";

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> steps = refs.get("steps") instanceof List<?> rawSteps
                ? (List<Map<String, Object>>) rawSteps : List.of();
        List<String> howToSolve = steps.stream().map(s -> str(s.get("text"))).toList();

        Map<String, Object> plan = new LinkedHashMap<>();
        plan.put("title", refs.get("title"));
        plan.put("category", advice.category().name());
        plan.put("safetyLevel", safety);
        plan.put("diyAllowed", advice.diyAllowed());
        plan.put("diagnosis", refs.get("diagnosis"));
        plan.put("warning", refs.get("warning"));
        plan.put("whatToDoNow", howToSolve.isEmpty() ? str(refs.get("warning")) : howToSolve.get(0));
        plan.put("howToSolve", howToSolve);
        List<String> toolsAndParts = new ArrayList<>();
        if (refs.get("tools") instanceof List<?> tools) {
            for (Object tool : tools) toolsAndParts.add(str(tool));
        }
        if (refs.get("parts") instanceof List<?> parts) {
            for (Object part : parts) {
                if (part instanceof Map<?, ?> p) {
                    String name = str(p.get("name"));
                    long lo = toLong(p.get("pkrMin"));
                    long hi = toLong(p.get("pkrMax"));
                    toolsAndParts.add(hi > 0 ? name + " (PKR " + lo + "–" + hi + ")" : name);
                }
            }
        }
        plan.put("toolsAndParts", toolsAndParts);
        plan.put("estimatedPkrRange", est.totalMax() > 0 ? formatPkrRange(est.totalMin(), est.totalMax()) : null);
        plan.put("estimate", est.toMap());
        plan.put("timeEstimate", refs.get("timeEstimate"));
        plan.put("prevention", refs.get("prevention"));

        StringBuilder reply = new StringBuilder();
        reply.append(advice.diyAllowed() ? "✓ DIY_SAFE — " : "⚠ CALL_PROFESSIONAL — ")
                .append(str(refs.get("title"))).append("\n")
                .append(str(refs.get("warning"))).append("\n")
                .append(str(refs.get("diagnosis"))).append("\n");
        for (int i = 0; i < howToSolve.size(); i++) {
            reply.append(i + 1).append(". ").append(howToSolve.get(i)).append("\n");
        }
        if (est.totalMax() > 0) {
            reply.append("Estimated ").append(formatPkrRange(est.totalMin(), est.totalMax()))
                    .append(" · Tools/parts: ").append(String.join(", ",
                            toolsAndParts.stream().limit(4).toList())).append("\n");
        }
        if (!suggested.isEmpty()) {
            reply.append("Suggested verified local services are ready below — tap Book to confirm one.");
        }
        return new ChatResponse(
                reply.toString().trim(),
                outLang,
                Map.of(),
                List.of(),
                false,
                "open_homehelp",
                ENGINE_OFFLINE,
                refs,
                safety,
                plan,
                suggested
        );
    }

    /** Structured safety-first plan for flood / relief intake (professional response, never DIY). */
    private Map<String, Object> buildRescuePlan(
            String language, Map<String, Object> slots, List<String> missing
    ) {
        boolean ur = "ur".equals(language);
        boolean roman = "roman-ur".equals(language);
        String now = ur
                ? "فوراً محفوظ اونچی جگہ منتقل ہوں، بجلی/گیس بند کریں اور ریسکیو ٹیم کو کال کریں۔"
                : roman
                ? "Foran safe oonchi jagah chale jayein, bijli/gas band karein aur rescue team ko call karein."
                : "Move to a safe higher floor now, switch off electricity/gas if reachable, and call the rescue team.";
        String solve = ur
                ? "اپنا سیکٹر، قریبی نشان، افراد کی تعداد اور ضرورت بتائیں تاکہ ریسکیو درخواست بھیجی جا سکے۔"
                : roman
                ? "Apna sector, near landmark, kitne log aur kya chahiye batayein taake rescue request bhej sakein."
                : "Share your sector, nearby landmark, household size and need so we can send a grounded rescue request.";
        List<String> steps = List.of(
                now,
                solve,
                ur ? "تصدیق کے بعد درخواست ڈسپیچ ڈیسک کو بھیج دی جائے گی۔"
                        : roman ? "Confirm karne par request dispatch desk ko bhej di jayegi."
                        : "Confirm & Send Request to dispatch the ticket to the response desk."
        );
        List<String> gear = ur
                ? List.of("ہنگامی پہنچ", "پینے کا پانی", "ادویات / پہلا امدادی خانہ", "موبائل اور چارج")
                : roman
                ? List.of("Emergency kit", "Drinking water", "Medicines / first aid", "Phone & charger")
                : List.of("Emergency go-bag", "Drinking water", "Medicines / first aid", "Phone & power bank");
        Map<String, Object> plan = new LinkedHashMap<>();
        plan.put("title", ur ? "سیلاب / ایمرجنسی ریسکیو" : roman ? "Flood / Emergency rescue" : "Flood / Emergency rescue");
        plan.put("category", "RESCUE");
        plan.put("safetyLevel", "CALL_PROFESSIONAL");
        plan.put("diyAllowed", false);
        plan.put("whatToDoNow", now);
        plan.put("howToSolve", steps);
        plan.put("toolsAndParts", gear);
        plan.put("estimatedPkrRange", null);
        plan.put("missingSlots", missing);
        plan.put("capturedSlots", slots);
        return plan;
    }

    private List<Map<String, Object>> suggestServices(ListingCategory category, List<ServiceListing> live) {
        if (live == null || live.isEmpty()) return List.of();
        List<ServiceListing> approved = live.stream()
                .filter(l -> l.status() == ListingStatus.APPROVED)
                .sorted(Comparator.comparingInt(ServiceListing::pkrMin))
                .toList();
        List<ServiceListing> source = category == null ? approved
                : approved.stream().filter(l -> l.category() == category).toList();
        if (source.isEmpty()) source = approved;
        return source.stream().limit(4).map(HomeAdvisorService::listingToMap).toList();
    }

    private static long toLong(Object raw) {
        if (raw instanceof Number n) return n.longValue();
        try { return raw == null ? 0 : Long.parseLong(str(raw)); } catch (NumberFormatException ignored) { return 0; }
    }

    private static String formatPkrRange(long min, long max) {
        return "PKR " + String.format(Locale.ENGLISH, "%,d", min) + " – " + String.format(Locale.ENGLISH, "%,d", max);
    }

    private static Integer detectHouseholdSize(String lower, String original) {
        Matcher withNoun = Pattern.compile(
                "(\\d{1,3})\\s*(?:people|person|persons|members|family|adults|residents|log|afraad|afrad|aadmi|bande|ghar walay|لوگ|افراد|بندے)",
                Pattern.CASE_INSENSITIVE
        ).matcher(original);
        if (withNoun.find()) {
            return clampPeople(Integer.parseInt(withNoun.group(1)));
        }
        Matcher familyOf = Pattern.compile("\\b(?:family|household|group|ghar|khandan)\\s*(?:of|mein|me)?\\s*(\\d{1,3})\\b", Pattern.CASE_INSENSITIVE)
                .matcher(lower);
        if (familyOf.find()) {
            return clampPeople(Integer.parseInt(familyOf.group(1)));
        }
        String words = String.join("|", WORD_NUMBERS.keySet());
        // Unicode-aware boundaries: Urdu script letters are not ASCII word characters,
        // so \\b would fail around "پانچ افراد".
        Matcher wordNoun = Pattern.compile(
                "(?<![\\p{L}\\p{N}])(" + words + ")\\s*(?:people|person|persons|members|family|adults|residents|"
                        + "log|afraad|afrad|aadmi|bande|ghar walay|bachay|children|kids|لوگ|افراد|بندے)(?![\\p{L}\\p{N}])",
                Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CHARACTER_CLASS
        ).matcher(lower);
        if (wordNoun.find()) {
            Integer val = WORD_NUMBERS.get(wordNoun.group(1).toLowerCase(Locale.ROOT));
            if (val != null) return clampPeople(val);
        }
        // Fallback: if message is purely a short number response ("6" or "6 لوگ")
        Matcher pureNumber = Pattern.compile("^\\s*(\\d{1,2})\\s*(?:log|afraad|people)?\\s*$", Pattern.CASE_INSENSITIVE).matcher(lower);
        if (pureNumber.find()) {
            return clampPeople(Integer.parseInt(pureNumber.group(1)));
        }
        return null;
    }

    private static String extractLandmark(String text, Map<String, Object> slots) {
        Matcher explicit = Pattern.compile(
                "(?i)(?:near|opposite|behind|at|beside|ke paas|ke qareeb|ke samne|ke peeche|paas|road|street|gali|chowk|pul|masjid|mosque|school|market|bridge|hospital|bakery|depot|pump|colony|village|basti|mohalla|کے پاس|کے قریب|گلی|مسجد|اسکول|پل|چوک|مارکیٹ)\\s*([^,;\\.\\n]{2,55})"
        ).matcher(text);
        if (explicit.find()) {
            String fullPhrase = text.substring(Math.max(0, explicit.start()), Math.min(text.length(), explicit.end())).trim();
            fullPhrase = fullPhrase.replaceAll("(?i)\\b(?:sector|block)\\s*[a-d1-4]\\b", "").replaceAll("\\s+", " ").trim();
            if (fullPhrase.length() >= 3) return truncate(fullPhrase, 80);
        }

        // Known landmark phrases directly present anywhere
        Matcher named = Pattern.compile(
                "(?i)\\b(canal view[^,;]*|street\\s*\\d+[^,;]*|govt school[^,;]*|main market bridge|riverbank clinic|highland bus stand|city bakery|mosque courtyard|masjid[^,;]*|drainage pumping station|gulshan[^,;]*)\\b"
        ).matcher(text);
        if (named.find()) {
            return truncate(named.group(1).trim(), 80);
        }

        // If user sent a concise answer when landmark was missing and sector or words exist
        if (slots.get("landmark") == null && text.length() >= 4 && text.length() <= 65 && !text.matches("^\\d+$")) {
            boolean hasPlaceWords = Pattern.compile("(?i)(near|road|street|gali|chowk|gate|school|mosque|masjid|bridge|pul|home|house|roof|colony|village|basti|گلی|مسجد|اسکول|گھر|روڈ|پل)").matcher(text).find();
            if (hasPlaceWords) {
                return truncate(text, 80);
            }
        }
        return null;
    }

    public static List<String> computeMissingSlots(Map<String, Object> slots) {
        List<String> missing = new ArrayList<>();
        if (isBlank(str(slots.get("sector")))) missing.add("sector");
        if (str(slots.get("landmark")).trim().length() < 3) missing.add("landmark");
        if (parseValidIntOrNull(slots.get("householdSize")) == null) missing.add("householdSize");
        if (isBlank(str(slots.get("needType")))) missing.add("needType");
        return missing;
    }

    private Map<String, Object> buildTriageReference(Map<String, Object> slots) {
        String sector = str(slots.get("sector"));
        String landmark = str(slots.get("landmark"));
        int hh = Optional.ofNullable(parseValidIntOrNull(slots.get("householdSize"))).orElse(1);
        NeedType need = parseNeedOrDefault(str(slots.get("needType")), NeedType.RESCUE);
        RescueRequest previewReq = new RescueRequest(
                UUID.randomUUID(),
                landmark.isBlank() ? (sector.isBlank() ? "Unspecified" : sector) : landmark,
                sector.isBlank() ? "Sector A" : sector,
                hh,
                need,
                toBool(slots.get("medicalFlag")),
                toBool(slots.get("childrenFlag")),
                toBool(slots.get("elderlyFlag")),
                str(slots.get("notes")),
                RequestStatus.PENDING,
                clock.now(),
                null
        );
        TriageResult triage = triageService.score(previewReq, clock.now());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("priorityScore", triage.score());
        out.put("scoreBreakdown", triage.breakdown());
        return out;
    }

    // -------------------- Empathetic Offline Replies --------------------

    private String buildOfflineIntakeReply(String lang, Map<String, Object> slots, List<String> missing, String userMessage) {
        if (missing.isEmpty()) {
            String sector = str(slots.get("sector"));
            String landmark = str(slots.get("landmark"));
            int hh = parseValidIntOrNull(slots.get("householdSize"));
            String need = str(slots.get("needType"));
            if ("ur".equals(lang)) {
                return "میں نے آپ کی تفصیلات محفوظ کر لی ہیں: " + sector + " (" + landmark + ")، "
                        + hh + " افراد، ضرورت: " + needLabelUr(need)
                        + "۔ براہِ کرم نیچے کارڈ چیک کریں اور تصدیق کے لیے Confirm & Send Request بٹن دبائیں۔ گھبرائیں نہیں، ہم آپ کے ساتھ ہیں۔";
            }
            if ("roman-ur".equals(lang)) {
                return "Main ne aap ki saari tafseelat note kar li hain: " + sector + " (" + landmark + "), "
                        + hh + " afraad, zaroorat: " + needLabelRoman(need)
                        + ". Meharbani karke neeche card check karein aur Confirm & Send Request dabayein. Hausla rakhein, madad ke liye queue mein shamil kiya ja raha hai.";
            }
            return "I have captured your complete details: " + sector + " (" + landmark + ") for "
                    + hh + " people (" + need.toLowerCase(Locale.ROOT) + " assistance). Please review the card below and press Confirm & Send Request. Stay safe and on higher ground if water rises.";
        }

        // Ask for at most 1-2 missing fields empathetically
        List<String> askList = missing.size() > 2 ? missing.subList(0, 2) : missing;
        String capturedSummary = summarizeCaptured(slots, lang);

        if ("ur".equals(lang)) {
            List<String> qs = new ArrayList<>();
            if (askList.contains("sector")) qs.add("آپ کس سیکٹر (Sector A, B, C یا D) میں ہیں؟");
            if (askList.contains("landmark")) qs.add("قریبی کوئی مشہور جگہ یا گلی بتا دیں");
            if (askList.contains("householdSize")) qs.add("وہاں کتنے افراد کو مدد چاہیے؟");
            if (askList.contains("needType")) qs.add("سب سے فوری ضرورت کیا ہے (ریسکیو، طبی امداد، خوراک یا پناہ گاہ)؟");
            String prefix = capturedSummary.isEmpty() ? "ہم آپ کی مدد کے لیے حاضر ہیں۔ " : "ٹھیک ہے، " + capturedSummary + " نوٹ کر لیا گیا ہے۔ ";
            return prefix + "براہِ کرم بتائیں: " + String.join(" اور ", qs) + "۔";
        }
        if ("roman-ur".equals(lang)) {
            List<String> qs = new ArrayList<>();
            if (askList.contains("sector")) qs.add("aap kis sector mein hain (Sector A, B, C ya D)?");
            if (askList.contains("landmark")) qs.add("qareebi koi mashhoor jagah ya gali bata dein");
            if (askList.contains("householdSize")) qs.add("wahan kitne log / afraad hain?");
            if (askList.contains("needType")) qs.add("sab se fori kya chahiye (rescue, medical, khana ya shelter)?");
            String prefix = capturedSummary.isEmpty() ? "Ghabrayein nahi, hum madad ke liye yahan hain. " : "Theek hai, " + capturedSummary + " note ho gaya hai. ";
            return prefix + "Meharbani karke batayein: " + String.join(" aur ", qs);
        }

        List<String> qs = new ArrayList<>();
        if (askList.contains("sector")) qs.add("which sector you are in (Sector A, B, C, or D)");
        if (askList.contains("landmark")) qs.add("a nearby street or landmark so the rescue team can locate you");
        if (askList.contains("householdSize")) qs.add("how many people are with you");
        if (askList.contains("needType")) qs.add("what help you need most right now (rescue, medical, food, or shelter)");
        String prefix = isBlank(userMessage)
                ? "Hello, I am Rahat AI. Stay calm—tell me what happened in English, Urdu, or Roman Urdu. "
                : (capturedSummary.isEmpty() ? "I am here to help you get assistance quickly. " : "Got it—I noted " + capturedSummary + ". ");
        return prefix + "Could you please share " + String.join(" and ", qs) + "?";
    }

    private String buildOfflineCopilotReply(String question, String lang, Map<String, Object> snapshot) {
        String q = question.toLowerCase(Locale.ROOT);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> sectorStats = (List<Map<String, Object>>) snapshot.get("sectors");
        int pending = toInt(snapshot.get("pendingRequests"), 0);
        int assigned = toInt(snapshot.get("assignedRequests"), 0);
        int criticalOpen = toInt(snapshot.get("criticalOpenRequests"), 0);
        int freeBoats = toInt(snapshot.get("freeBoats"), 0);
        int totalBoats = toInt(snapshot.get("totalBoats"), 0);
        int freeResources = toInt(snapshot.get("freeResources"), 0);
        int totalResources = toInt(snapshot.get("totalResources"), 0);
        int usableBoxes = toInt(snapshot.get("usableFoodBoxes"), 0);
        int soonBoxes = toInt(snapshot.get("expiringSoonBoxes"), 0);
        int expiredBatches = toInt(snapshot.get("expiredBatches"), 0);
        boolean auditValid = Boolean.TRUE.equals(snapshot.get("auditValid"));
        long auditCount = toLong(snapshot.get("auditTotalRecords"), 0);
        String topSector = str(snapshot.get("mostCriticalSector"));
        int topSectorPending = toInt(snapshot.get("mostCriticalSectorPending"), 0);
        int topSectorCritical = toInt(snapshot.get("mostCriticalSectorCritical"), 0);

        if (q.contains("audit") || q.contains("ledger") || q.contains("hash") || q.contains("tamper") || q.contains("آڈٹ")) {
            if ("roman-ur".equals(lang)) {
                return "Audit ledger " + (auditValid ? "bilkul mehfooz (verified)" : "check karna zaroori hai")
                        + ": kul " + auditCount + " SHA-256 chain records verified hain.";
            }
            if ("ur".equals(lang)) {
                return "آڈٹ لیجر " + (auditValid ? "تصدیق شدہ اور محفوظ ہے" : "توجہ طلب ہے")
                        + ": کل " + auditCount + " SHA-256 ریکارڈز موجود ہیں۔";
            }
            return "Audit ledger integrity is " + (auditValid ? "VERIFIED INTACT" : "FLAGGED")
                    + " across " + auditCount + " SHA-256 hash-chained records.";
        }

        if (q.contains("boat") || q.contains("fleet") || q.contains("resource") || q.contains("food") || q.contains("box")
                || q.contains("stock") || q.contains("expir") || q.contains("kashti") || q.contains("khana")) {
            if ("roman-ur".equals(lang)) {
                return "Is waqt " + freeBoats + "/" + totalBoats + " boats free hain (kul " + freeResources + "/" + totalResources
                        + " units available). Food stock mein " + usableBoxes + " usable boxes maujood hain ("
                        + soonBoxes + " boxes jaldi expire hone wale, " + expiredBatches + " expired batches locked).";
            }
            if ("ur".equals(lang)) {
                return "اس وقت " + freeBoats + "/" + totalBoats + " کشتیاں اور کل " + freeResources + "/" + totalResources
                        + " یونٹس دستیاب ہیں۔ خوراک کے " + usableBoxes + " قابلِ استعمال ڈبے موجود ہیں (" + soonBoxes + " جلد ختم ہونے والے، " + expiredBatches + " زائد المیعاد بند)۔";
            }
            return "Fleet & supply snapshot: " + freeBoats + " of " + totalBoats + " boats available ("
                    + freeResources + " of " + totalResources + " total teams free). Relief stock holds "
                    + usableBoxes + " usable food boxes (" + soonBoxes + " expiring soon, " + expiredBatches + " expired batches blocked).";
        }

        if (q.contains("sector") || q.contains("critical") || q.contains("urgent") || q.contains("route")
                || q.contains("pending") || q.contains("queue") || q.contains("سیکٹر")) {
            StringBuilder details = new StringBuilder();
            for (int i = 0; i < Math.min(4, sectorStats.size()); i++) {
                Map<String, Object> s = sectorStats.get(i);
                if (i > 0) details.append("; ");
                details.append(s.get("sector")).append(": ").append(s.get("pending")).append(" pending (")
                        .append(s.get("critical")).append(" critical)");
            }
            if ("roman-ur".equals(lang)) {
                return "Sab se critical ilaaqa is waqt " + topSector + " hai (" + topSectorPending + " pending, "
                        + topSectorCritical + " critical >=80). Kul " + pending + " pending aur " + assigned
                        + " assigned requests hain. Details: " + details + ".";
            }
            if ("ur".equals(lang)) {
                return "اس وقت سب سے زیادہ حساس علاقہ " + topSector + " ہے (" + topSectorPending + " زیرِ التوا، "
                        + topSectorCritical + " انتہائی ہنگامی)۔ کل " + pending + " زیرِ التوا اور " + assigned + " تفویض شدہ درخواستیں ہیں۔";
            }
            return "Most critical zone right now is " + topSector + " with " + topSectorPending + " pending ticket(s) ("
                    + topSectorCritical + " critical >=80). Overall queue: " + pending + " pending, " + assigned
                    + " assigned, " + criticalOpen + " open critical. Breakdown — " + details + ".";
        }

        return String.format(Locale.ROOT,
                "Live ops summary: %s is highest load (%d pending, %d critical). Total queue: %d pending, %d assigned | Fleet free: %d/%d (%d/%d boats) | Usable food: %d boxes | Audit chain: %s (%d records).",
                topSector, topSectorPending, topSectorCritical, pending, assigned,
                freeResources, totalResources, freeBoats, totalBoats,
                usableBoxes, auditValid ? "VERIFIED" : "ATTENTION", auditCount);
    }

    // -------------------- Grounded DB Snapshot for Coordinator Copilot --------------------

    public Map<String, Object> buildLiveOpsSnapshot() {
        List<RescueRequest> allReqs = requestService.listAll();
        List<Resource> allRes = resourceRepo.findAll();
        List<Donation> allDonations = expiryService.sortDonationsByUrgency(donationRepo.findAll());
        AuditVerification audit = auditRepo.verifyIntegrity();

        int pending = 0, assigned = 0, completed = 0, criticalOpen = 0;
        Map<String, int[]> bySector = new LinkedHashMap<>();
        for (String sec : FloodRoutingService.SECTORS) bySector.put(sec, new int[]{0, 0, 0}); // pending, critical, total

        for (RescueRequest r : allReqs) {
            if (r.status() == RequestStatus.PENDING || r.status() == RequestStatus.QUEUED_OFFLINE) {
                pending++;
                if (r.storedPriorityScore() >= 80) criticalOpen++;
            } else if (r.status() == RequestStatus.ASSIGNED) {
                assigned++;
                if (r.storedPriorityScore() >= 80) criticalOpen++;
            } else if (r.status() == RequestStatus.COMPLETED) {
                completed++;
            }

            String matchedSec = normalizeSectorOrNull(r.area());
            if (matchedSec != null && bySector.containsKey(matchedSec)) {
                int[] counts = bySector.get(matchedSec);
                counts[2]++;
                if (r.status() == RequestStatus.PENDING || r.status() == RequestStatus.QUEUED_OFFLINE) {
                    counts[0]++;
                    if (r.storedPriorityScore() >= 80) counts[1]++;
                }
            }
        }

        List<Map<String, Object>> sectorList = new ArrayList<>();
        String topSector = "Sector A";
        int topWeight = -1;
        int topPending = 0;
        int topCritical = 0;
        for (Map.Entry<String, int[]> e : bySector.entrySet()) {
            int[] c = e.getValue();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("sector", e.getKey());
            row.put("pending", c[0]);
            row.put("critical", c[1]);
            row.put("total", c[2]);
            sectorList.add(row);
            int rankScore = c[1] * 100 + c[0] * 10 + c[2];
            if (rankScore > topWeight) {
                topWeight = rankScore;
                topSector = e.getKey();
                topPending = c[0];
                topCritical = c[1];
            }
        }
        sectorList.sort((a, b) -> Integer.compare(
                toInt(b.get("critical"), 0) * 100 + toInt(b.get("pending"), 0),
                toInt(a.get("critical"), 0) * 100 + toInt(a.get("pending"), 0)));

        int totalRes = allRes.size();
        int freeRes = 0, totalBoats = 0, freeBoats = 0;
        List<String> freeUnitIds = new ArrayList<>();
        for (Resource res : allRes) {
            if (res.type() == ResourceType.BOAT) {
                totalBoats++;
                if (res.available()) freeBoats++;
            }
            if (res.available()) {
                freeRes++;
                freeUnitIds.add(res.id() + " (" + res.area() + ")");
            }
        }

        int usableBoxes = 0, expiringSoonBoxes = 0, expiredBatches = 0;
        for (Donation d : allDonations) {
            ExpiryService.ExpiryAssessment ex = expiryService.assess(d);
            if (ex.status() == ExpiryService.ExpiryStatus.EXPIRED) {
                expiredBatches++;
            } else {
                usableBoxes += d.remainingBoxes();
                if (ex.status() == ExpiryService.ExpiryStatus.EXPIRING_SOON) {
                    expiringSoonBoxes += d.remainingBoxes();
                }
            }
        }

        FloodRoutingService.RoutePlan highFloodRoute = routingService.shortestRoute("Sector A", "Sector D", 2);

        Map<String, Object> snap = new LinkedHashMap<>();
        snap.put("totalRequests", allReqs.size());
        snap.put("pendingRequests", pending);
        snap.put("assignedRequests", assigned);
        snap.put("completedRequests", completed);
        snap.put("criticalOpenRequests", criticalOpen);
        snap.put("mostCriticalSector", topSector);
        snap.put("mostCriticalSectorPending", topPending);
        snap.put("mostCriticalSectorCritical", topCritical);
        snap.put("sectors", sectorList);
        snap.put("totalResources", totalRes);
        snap.put("freeResources", freeRes);
        snap.put("totalBoats", totalBoats);
        snap.put("freeBoats", freeBoats);
        snap.put("freeUnitIds", freeUnitIds);
        snap.put("usableFoodBoxes", usableBoxes);
        snap.put("expiringSoonBoxes", expiringSoonBoxes);
        snap.put("expiredBatches", expiredBatches);
        snap.put("auditValid", audit.valid());
        snap.put("auditTotalRecords", audit.totalRecords());
        snap.put("auditMessage", audit.message());
        snap.put("floodWarningBlockedRoads", highFloodRoute.blockedRoads().size());
        return snap;
    }

    // -------------------- Tier 1 External LLM HTTP Client (Optional) --------------------

    private static LlmGateway createDefaultGateway(String geminiKey, String openAiKey) {
        if (!isBlank(geminiKey)) {
            String model = isBlank(envKey("GEMINI_MODEL")) ? "gemini-2.5-flash" : envKey("GEMINI_MODEL");
            HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
            return (systemPrompt, userPayloadJson) -> callGemini(http, geminiKey.trim(), model, systemPrompt, userPayloadJson);
        }
        if (!isBlank(openAiKey)) {
            String model = isBlank(envKey("OPENAI_MODEL")) ? "gpt-4o-mini" : envKey("OPENAI_MODEL");
            HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
            return (systemPrompt, userPayloadJson) -> callOpenAi(http, openAiKey.trim(), model, systemPrompt, userPayloadJson);
        }
        return null;
    }

    private static String callGemini(HttpClient http, String apiKey, String model, String systemPrompt, String userJson) throws Exception {
        String url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + apiKey;
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("systemInstruction", Map.of("parts", List.of(Map.of("text", systemPrompt))));
        body.put("contents", List.of(Map.of("role", "user", "parts", List.of(Map.of("text", userJson)))));
        body.put("generationConfig", Map.of("responseMimeType", "application/json", "temperature", 0.25));

        HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                .timeout(LLM_TIMEOUT)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JsonUtil.obj(body)))
                .build();
        HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            throw new IllegalStateException("Gemini HTTP " + response.statusCode());
        }
        Map<String, Object> root = JsonUtil.parseObject(response.body());
        @SuppressWarnings("unchecked")
        List<Object> candidates = (List<Object>) root.get("candidates");
        if (candidates == null || candidates.isEmpty()) return null;
        Map<String, Object> first = asMap(candidates.get(0));
        Map<String, Object> content = asMap(first.get("content"));
        @SuppressWarnings("unchecked")
        List<Object> parts = (List<Object>) content.get("parts");
        if (parts == null || parts.isEmpty()) return null;
        return str(asMap(parts.get(0)).get("text"));
    }

    private static String callOpenAi(HttpClient http, String apiKey, String model, String systemPrompt, String userJson) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("temperature", 0.25);
        body.put("response_format", Map.of("type", "json_object"));
        body.put("messages", List.of(
                Map.of("role", "system", "content", systemPrompt),
                Map.of("role", "user", "content", userJson)
        ));

        HttpRequest request = HttpRequest.newBuilder(URI.create("https://api.openai.com/v1/chat/completions"))
                .timeout(LLM_TIMEOUT)
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + apiKey)
                .POST(HttpRequest.BodyPublishers.ofString(JsonUtil.obj(body)))
                .build();
        HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            throw new IllegalStateException("OpenAI HTTP " + response.statusCode());
        }
        Map<String, Object> root = JsonUtil.parseObject(response.body());
        @SuppressWarnings("unchecked")
        List<Object> choices = (List<Object>) root.get("choices");
        if (choices == null || choices.isEmpty()) return null;
        Map<String, Object> msg = asMap(asMap(choices.get(0)).get("message"));
        return str(msg.get("content"));
    }

    private static String residentSystemPrompt(String language) {
        return "You are Rahat AI, an empathetic flood-relief intake assistant in RahatRelay. "
                + "Respond calmly, concisely, and empathetically in language='" + language + "' (en=English, ur=Urdu script, roman-ur=Roman Urdu). "
                + "Extract structured JSON slots from the user message merged with currentSlots: "
                + "sector ('Sector A'|'Sector B'|'Sector C'|'Sector D'|null), landmark (string|null), "
                + "householdSize (integer 1..30|null), needType ('RESCUE'|'MEDICAL'|'FOOD'|'SHELTER'|null), "
                + "medicalFlag (boolean), childrenFlag (boolean), elderlyFlag (boolean), notes (string). "
                + "Ask for at most 1-2 missing details per turn. Never fabricate emergency guarantees. "
                + "Return ONLY valid JSON: {\"reply\":\"...\",\"language\":\"" + language + "\",\"extractedSlots\":{...}}";
    }

    private static String copilotSystemPrompt(String language) {
        return "You are RahatRelay Command Copilot for emergency dispatch coordinators. "
                + "Answer strictly in language='" + language + "' using ONLY numbers from liveDatabaseSnapshot in the payload. "
                + "NEVER invent or estimate numbers not present in liveDatabaseSnapshot. "
                + "Return ONLY concise valid JSON: {\"reply\":\"...\",\"suggestedAction\":\"jump_to_queue|verify_ledger|open_relief|open_routes\"}";
    }

    // -------------------- Utilities --------------------

    private Map<String, Object> mergeLlmSlots(Map<String, Object> base, Map<String, Object> llm) {
        if (llm == null || llm.isEmpty()) return base;
        Map<String, Object> out = new LinkedHashMap<>(base);
        String llmSector = normalizeSectorOrNull(llm.get("sector"));
        if (llmSector != null && out.get("sector") == null) out.put("sector", llmSector);
        String llmLandmark = cleanTextOrNull(llm.get("landmark"), 80);
        if (llmLandmark != null && str(out.get("landmark")).trim().length() < 3) out.put("landmark", llmLandmark);
        Integer llmHh = parseValidIntOrNull(llm.get("householdSize"));
        if (llmHh != null && out.get("householdSize") == null) out.put("householdSize", llmHh);
        String llmNeed = normalizeNeedOrNull(llm.get("needType"));
        if (llmNeed != null && out.get("needType") == null) out.put("needType", llmNeed);
        if (toBool(llm.get("medicalFlag"))) out.put("medicalFlag", true);
        if (toBool(llm.get("childrenFlag"))) out.put("childrenFlag", true);
        if (toBool(llm.get("elderlyFlag"))) out.put("elderlyFlag", true);
        return out;
    }

    private static String inferCopilotAction(String message) {
        String q = str(message).toLowerCase(Locale.ROOT);
        if (q.contains("audit") || q.contains("ledger") || q.contains("verify")) return "verify_ledger";
        if (q.contains("food") || q.contains("box") || q.contains("stock") || q.contains("expir")) return "open_relief";
        return "jump_to_queue";
    }

    private static String summarizeCaptured(Map<String, Object> slots, String lang) {
        List<String> bits = new ArrayList<>();
        if (!isBlank(str(slots.get("sector")))) bits.add(str(slots.get("sector")));
        if (!isBlank(str(slots.get("landmark")))) bits.add(str(slots.get("landmark")));
        Integer hh = parseValidIntOrNull(slots.get("householdSize"));
        if (hh != null) bits.add(hh + ("ur".equals(lang) ? " افراد" : "roman-ur".equals(lang) ? " afraad" : " people"));
        if (!isBlank(str(slots.get("needType")))) bits.add(str(slots.get("needType")));
        return String.join(", ", bits);
    }

    private static String needLabelUr(String need) {
        return switch (str(need)) {
            case "MEDICAL" -> "طبی امداد";
            case "FOOD" -> "خوراک اور پانی";
            case "SHELTER" -> "محفوظ پناہ گاہ";
            default -> "ریسکیو / محفوظ منتقلی";
        };
    }

    private static String needLabelRoman(String need) {
        return switch (str(need)) {
            case "MEDICAL" -> "medical / dawai madad";
            case "FOOD" -> "khana / paani supplies";
            case "SHELTER" -> "mehfooz panah";
            default -> "rescue / mehfooz jagah";
        };
    }

    private static Map<String, Object> parseJsonSafely(String raw) {
        if (isBlank(raw)) return null;
        String s = raw.trim();
        if (s.startsWith("```")) {
            int firstBrace = s.indexOf('{');
            int lastBrace = s.lastIndexOf('}');
            if (firstBrace >= 0 && lastBrace > firstBrace) s = s.substring(firstBrace, lastBrace + 1);
        }
        if (!s.startsWith("{")) return null;
        return JsonUtil.parseObject(s);
    }

    private static String normalizeArabicDigits(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= '\u0660' && c <= '\u0669') sb.append((char) ('0' + (c - '\u0660')));
            else if (c >= '\u06F0' && c <= '\u06F9') sb.append((char) ('0' + (c - '\u06F0')));
            else sb.append(c);
        }
        return sb.toString();
    }

    private static String normalizeSectorOrNull(Object raw) {
        String s = str(raw).trim().toUpperCase(Locale.ROOT);
        if (s.isEmpty() || "NULL".equals(s)) return null;
        if (s.equals("A") || s.equals("SECTOR A")) return "Sector A";
        if (s.equals("B") || s.equals("SECTOR B")) return "Sector B";
        if (s.equals("C") || s.equals("SECTOR C")) return "Sector C";
        if (s.equals("D") || s.equals("SECTOR D")) return "Sector D";
        return null;
    }

    private static String normalizeNeedOrNull(Object raw) {
        String s = str(raw).trim().toUpperCase(Locale.ROOT);
        if (s.isEmpty() || "NULL".equals(s)) return null;
        return switch (s) {
            case "RESCUE", "MEDICAL", "FOOD", "SHELTER" -> s;
            default -> null;
        };
    }

    private static NeedType parseNeedOrDefault(String raw, NeedType def) {
        try { return NeedType.valueOf(raw); } catch (Exception e) { return def; }
    }

    private static Integer parseValidIntOrNull(Object raw) {
        if (raw == null) return null;
        try {
            int v = raw instanceof Number n ? n.intValue() : Integer.parseInt(String.valueOf(raw).trim());
            return v >= 1 ? clampPeople(v) : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static int clampPeople(int v) { return Math.max(1, Math.min(30, v)); }

    private static String cleanTextOrNull(Object raw, int max) {
        String s = str(raw).trim();
        if (s.isEmpty() || "null".equalsIgnoreCase(s)) return null;
        return truncate(s, max);
    }

    private static String truncate(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max).trim();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object obj) {
        return obj instanceof Map<?, ?> m ? (Map<String, Object>) m : new LinkedHashMap<>();
    }

    private static String envKey(String name) {
        String val = System.getenv(name);
        return val == null ? "" : val.trim();
    }

    private static String str(Object o) { return o == null ? "" : String.valueOf(o); }
    private static boolean isBlank(String s) { return s == null || s.trim().isEmpty(); }
    private static boolean toBool(Object o) { return o instanceof Boolean b ? b : "true".equalsIgnoreCase(str(o)); }
    private static int toInt(Object o, int def) { if (o instanceof Number n) return n.intValue(); try { return Integer.parseInt(str(o)); } catch (Exception e) { return def; } }
    private static long toLong(Object o, long def) { if (o instanceof Number n) return n.longValue(); try { return Long.parseLong(str(o)); } catch (Exception e) { return def; } }
}
