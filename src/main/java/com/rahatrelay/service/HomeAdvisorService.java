package com.rahatrelay.service;

import com.rahatrelay.model.ListingCategory;
import com.rahatrelay.model.ServiceListing;

import java.util.*;
import java.util.regex.Pattern;

/**
 * Deterministic, offline-capable Home Issue Advisor.
 * Classifies a daily-life problem, blocks unsafe DIY with an emergency safety plan,
 * otherwise returns 3-5 DIY steps, PKR parts/labor/total estimates, tools, prevention,
 * and the approved local providers who can do the job.
 *
 * Pure Java logic (no network, no database): fully explainable and unit-testable.
 */
public final class HomeAdvisorService {
    public static final String LANG_EN = "en";
    public static final String LANG_UR = "ur";
    public static final String LANG_ROMAN = "roman_urdu";

    private record Text(String en, String ur, String roman) {
        String get(String lang) {
            return LANG_UR.equals(lang) ? ur : LANG_ROMAN.equals(lang) ? roman : en;
        }
    }

    private record Part(Text name, int minPkr, int maxPkr, String qty) {}

    private record Topic(
            Text title,
            Text diagnosis,
            List<Text> steps,
            List<Part> parts,
            List<Text> tools,
            Text time,
            Text prevention,
            int laborMin,
            int laborMax
    ) {}

    private static Text t(String en, String ur, String roman) {
        return new Text(en, ur, roman);
    }

    public record Estimate(int partsMin, int partsMax, int laborMin, int laborMax, int totalMin, int totalMax) {
        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("currency", "PKR");
            m.put("partsMin", partsMin);
            m.put("partsMax", partsMax);
            m.put("laborMin", laborMin);
            m.put("laborMax", laborMax);
            m.put("totalMin", totalMin);
            m.put("totalMax", totalMax);
            return m;
        }
    }

    public record Advice(
            String language,
            ListingCategory category,
            String topicKey,
            boolean diyAllowed,
            Text title,
            Text warning,
            Text diagnosis,
            List<Text> steps,
            List<Part> parts,
            List<Text> tools,
            Text time,
            Text prevention,
            int laborMin,
            int laborMax
    ) {
        public Estimate estimate() {
            int pMin = parts.stream().mapToInt(Part::minPkr).sum();
            int pMax = parts.stream().mapToInt(Part::maxPkr).sum();
            return new Estimate(pMin, pMax, laborMin, laborMax, pMin + laborMin, pMax + laborMax);
        }

        public Map<String, Object> toMap(List<ServiceListing> matchedListings) {
            String lang = language;
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("language", lang);
            out.put("category", category.name());
            out.put("topic", topicKey);
            out.put("diyAllowed", diyAllowed);
            out.put("safetyLevel", diyAllowed ? "DIY_SAFE" : "CALL_PROFESSIONAL");
            out.put("title", title.get(lang));
            out.put("warning", warning.get(lang));
            out.put("diagnosis", diagnosis.get(lang));
            out.put("steps", steps.stream().map(s -> {
                Map<String, Object> step = new LinkedHashMap<>();
                step.put("text", s.get(lang));
                return step;
            }).toList());
            out.put("parts", parts.stream().map(p -> {
                Map<String, Object> part = new LinkedHashMap<>();
                part.put("name", p.name.get(lang));
                part.put("qty", p.qty);
                part.put("pkrMin", p.minPkr);
                part.put("pkrMax", p.maxPkr);
                return part;
            }).toList());
            out.put("tools", tools.stream().map(x -> x.get(lang)).toList());
            out.put("timeEstimate", time.get(lang));
            out.put("prevention", prevention.get(lang));
            out.put("estimate", estimate().toMap());
            out.put("listings", matchedListings.stream().map(HomeAdvisorService::listingToMap).toList());
            return out;
        }
    }

    public static Map<String, Object> listingToMap(ServiceListing l) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", l.id());
        m.put("providerUsername", l.providerUsername());
        m.put("providerName", l.providerName());
        m.put("category", l.category().name());
        m.put("title", l.title());
        m.put("description", l.description());
        m.put("area", l.area());
        m.put("phone", l.phone());
        m.put("pkrMin", l.pkrMin());
        m.put("pkrMax", l.pkrMax());
        m.put("status", l.status().name());
        return m;
    }

    // -------------------- Language & category detection --------------------

    private static final Pattern URDU_SCRIPT = Pattern.compile("[\\u0600-\\u06FF]");
    private static final Pattern ROMAN_URDU = Pattern.compile(
            "\\b(pani|paani|bijli|madad|ghar|kamra|nap|nal|nalka|tonti|motar|motor|mistri|nalla|tipta|tiptay|tapak|tapka|urta|urte|"
                    + "safai|ganda|chhat|deewar|diwar|kaam|karna|karayein|karein|lagayein|dekhein|pankha|chulha|"
                    + "chahiye|zaroorat|hai|hain|mein|aur|se|par|pe|ke|ki|ka|kitna|kitne|paisay|"
                    + "kharcha|kaise|theek|garam|thanda|nahi|nhi|nahin|batao|bana|changari|karant|jhatka|badbu|seelan|darar)\\b",
            Pattern.CASE_INSENSITIVE);

    public static String resolveLanguage(String requested, String text) {
        String r = requested == null ? "" : requested.trim().toLowerCase(Locale.ROOT);
        if (LANG_UR.equals(r) || "urdu".equals(r)) return LANG_UR;
        if (LANG_ROMAN.equals(r) || "roman-ur".equals(r) || "roman".equals(r) || "roman urdu".equals(r)) return LANG_ROMAN;
        if (LANG_EN.equals(r) || "english".equals(r)) return LANG_EN;
        if (URDU_SCRIPT.matcher(text == null ? "" : text).find()) return LANG_UR;
        if (ROMAN_URDU.matcher(text == null ? "" : text).find()) return LANG_ROMAN;
        return LANG_EN;
    }

    private static final Map<ListingCategory, List<String>> CATEGORY_WORDS = Map.of(
            ListingCategory.ELECTRICAL, words("electric", "electrical", "light", "bulb", "fan", "socket", "switch",
                    "wire", "wiring", "breaker", "mcb", "fuse", "power", "current", "short", "spark", "ups", "inverter",
                    "voltage", "stabilizer", "ترسیل", "بجلی",
                    "لائٹ", "پنکھا", "ساکٹ", "سوئچ", "تار", "فیوز", "bijli", "pankha", "taar", "fan", "bulb", "socket", "switch", "wire", "fuse", "ups", "inverter"),
            ListingCategory.PLUMBING, words("tap", "faucet", "pipe", "leak", "water", "sink", "drain", "motor",
                    "pump", "booster", "tube", "shower", "نل", "ٹونٹی", "پائپ", "پانی", "لیک", "نالا", "موٹر", "ٹپک", "nap", "nal", "nalka", "tonti", "tap",
                    "pani", "paani", "pipe", "leak", "tipta", "tapak", "nalla", "motar", "motor", "pump"),
            ListingCategory.SANITARY, words("toilet", "commode", "flush", "sewer", "septic", "sanitary",
                    "garbage", "waste", "bathroom", "washroom", "smell", "ٹوائلٹ", "کمود", "فلش", "سیور", "گندا",
                    "گندگی", "صفائی", "بیت الخلا", "بدبو", "toilet", "commode", "flush", "sewer", "ganda", "safai", "badbu", "bathroom"),
            ListingCategory.APPLIANCE, words("fridge", "refrigerator", "washing machine", "washer", "air conditioner",
                    "ac", "geyser", "water heater", "heater", "microwave", "oven", "tv", "freezer", "دھلائی",
                    "فریج", "واشنگ", "اے سی", "گیزر", "ہیٹر", "چولہا", "fridge", "washing", "machine", "ac", "geyser", "heater", "chulha"),
            ListingCategory.CIVIL, words("wall", "crack", "plaster", "tile", "paint", "roof", "ceiling", "concrete",
                    "floor", "door", "lock", "hinge", "wood", "carpenter", "diwar", "دیوار", "درار", "چھت", "پلستر", "ٹائل", "پینٹ", "سیمنٹ", "دراز", "تالا", "deewar", "darar", "seelan", "chhat", "tile", "paint", "door", "lock"),
            ListingCategory.CLEANING, words("clean", "cleaning", "dust", "mold", "mould", "pest", "insect", "cockroach",
                    "termite", "صفائی", "گندگی", "کیڑے", "دھول", "پھپھوندی", "سفائی", "safai", "keere", "phaphundi", "dust", "mold")
    );

    private static List<String> words(String... w) {
        return Arrays.asList(w);
    }

    public static ListingCategory detectCategory(String issue) {
        String lower = issue == null ? "" : issue.toLowerCase(Locale.ROOT);
        ListingCategory best = ListingCategory.GENERAL;
        int bestHits = 0;
        for (Map.Entry<ListingCategory, List<String>> e : CATEGORY_WORDS.entrySet()) {
            int hits = 0;
            for (String kw : e.getValue()) {
                if (lower.contains(kw)) hits++;
            }
            if (hits > bestHits) {
                bestHits = hits;
                best = e.getKey();
            }
        }
        return best;
    }

    private static final List<String> DANGEROUS_WORDS = words(
            "spark", "sparking", "burning", "burn", "fire", "smoke", "smell of gas", "gas leak", "gas",
            "electrocution", "electric shock", "get shocked", "shock", "high voltage", "transformer",
            "main panel", "distribution board", "exposed wire", "bare wire", "water in socket", "live wire",
            "short circuit", "breaker keeps tripping", "tripping", "fuse keeps blowing", "sewer backup",
            "sewage overflow", "wall collapse", "collapsing", "structural", "ceiling falling",
            "چنگاری", "آگ", "جلی", "جلنا", "گیس", "گیس کی بو", "کرنٹ", "بجلی کا کرنٹ", "شارٹ", "دھواں",
            "دیوار گر", "چھت گر", "سیور اُبلا", "پانی بجلی", "ننگی تار", "کھلی تار",
            "changari", "chingari", "aag", "jali", "gas leak", "gas ki bo", "gas ki boo", "current", "karant",
            "jhatka", "short circuit", "dhuan", "deewar gir", "chhat gir", "nangi taar", "khuli taar"
    );

    /** Safety gate: returns true when the issue must be handled by a professional/emergency service. */
    public static boolean isDangerous(String issue, ListingCategory category) {
        String lower = issue == null ? "" : issue.toLowerCase(Locale.ROOT);
        for (String kw : DANGEROUS_WORDS) {
            if (lower.contains(kw)) return true;
        }
        // "gas" in a plumbing context is always dangerous; "geyser gas" too.
        return false;
    }

    public static List<ServiceListing> matchListings(ListingCategory category, List<ServiceListing> approved, int limit) {
        List<ServiceListing> same = approved.stream()
                .filter(l -> l.category() == category)
                .sorted(Comparator.comparingInt(ServiceListing::pkrMin))
                .toList();
        List<ServiceListing> source = same.isEmpty() ? approved : same;
        return source.stream().limit(limit).toList();
    }

    // -------------------- Curated trilingual guide catalog --------------------

    private static final Text SAFETY_WARNING = t(
            "STOP: This is not a safe DIY repair. Turn off the main supply if safe to do so, keep water and hands away from electricity, evacuate the room if there is fire, gas or structural danger, and call a qualified professional or emergency service immediately.",
            "رکیں: یہ خود کرنے کے لیے محفوظ نہیں ہے۔ اگر محفوظ ہو تو مرکزی بجلی/گیس بند کریں، پانی اور ہاتھ بجلی سے دور رکھیں، آگ، گیس یا دیوار گرنے کے خطرے پر کمرہ چھوڑ دیں اور فوراً ماہر ورکر یا ایمرجنسی سروس کو بلائیں۔",
            "RUKEN: Yeh khud karne ke liye safe nahi hai. Agar safe ho to main supply band karein, pani aur hath bijli se door rakhein, aag/gas/deewar girne ke khatre par kamra chhor dein aur foran qualified professional ya emergency service ko bulayein."
    );

    private static final Text SAFE_WARNING = t(
            "Safe to attempt with basic tools. Turn off the relevant supply first. If the problem involves live wiring, gas, or heavy water damage, stop and book a verified professional.",
            "بنیادی اوزاروں کے ساتھ خود کرنا محفوظ ہے۔ پہلے متعلقہ بجلی یا پانی بند کریں۔ اگر زندہ تار، گیس یا زیادہ پانی کا مسئلہ ہو تو رک کر ماہر فراہم کنندہ سے بکنگ کریں۔",
            "Basic tools ke saath khud karna safe hai. Pehle mutaliqa bijli ya pani band karein. Agar live wire, gas ya zyada pani ka masla ho to ruk kar verified professional se booking karein."
    );

    private static final Advice DANGEROUS_ADVICE = new Advice(
            "", ListingCategory.GENERAL, "EMERGENCY", false,
            t("Safety first — call a professional", "حفاظت پہلے — ماہر کو بلائیں", "Safety pehle — professional ko bulayein"),
            SAFETY_WARNING,
            t("The symptoms you described can cause fire, electrocution, flooding or structural injury. Do not open panels, joints or walls yourself.",
                    "آپ نے جس علامت کا ذکر کیا ہے وہ آگ، بجلی کا کرنٹ، سیلاب یا دیوار گرنے کا خطرہ پیدا کر سکتی ہے۔ پینل، جوڑ یا دیوار خود نہ کھولیں۔",
                    "Aap ne jis alamat ka zikr kiya hai woh aag, current, selab ya deewar girne ka khatra paida kar sakti hai. Panel, joint ya deewar khud na kholein."),
            List.of(
                    t("Switch off the main breaker / water valve only if you can reach it safely.", "اگر محفوظ طریقے سے پہنچ سکتے ہیں تو مرکزی بریکر / پانی کا والو بند کریں۔", "Agar safe tareeqe se pahunch sakte hain to main breaker / pani ka valve band karein."),
                    t("Keep children and elderly away; do not touch wet switches or cables.", "بچوں اور بزرگوں کو دور رکھیں؛ گیلے سوئچ یا تاروں کو ہاتھ نہ لگائیں۔", "Bachon aur buzurgon ko door rakhein; geelay switch ya cables ko hath na lagayein."),
                    t("If there is smoke, gas smell or falling debris, leave the area and alert neighbours.", "دھواں، گیس کی بو یا گرنے والے ملبے کی صورت میں علاقہ چھوڑ کر پڑوسیوں کو آگاہ کریں۔", "Dhuan, gas ki bo ya girte malebe ki surat mein ilaqa chhor kar padosiyon ko agah karein."),
                    t("Book a verified local professional from the listings below or call emergency services.", "نیچے دیے گئے تصدیق شدہ مقامی فراہم کنندہ سے بکنگ کریں یا ایمرجنسی سروس کو کال کریں۔", "Neeche diye gaye verified local provider se booking karein ya emergency services ko call karein.")
            ),
            List.of(), List.of(),
            t("Immediate — do not wait", "فوری — انتظار نہ کریں", "Foran — wait na karein"),
            t("Schedule an annual safety inspection of wiring, gas lines and roof drainage.", "ہر سال بجلی، گیس اور چھت کے نالوں کی حفاظتی جانچ کروائیں۔", "Har saal wiring, gas lines aur chhat ke nalon ki safety inspection karayein."),
            0, 0
    );

    private static final Map<String, Topic> TOPICS = buildTopics();

    private static Map<String, Topic> buildTopics() {
        Map<String, Topic> map = new LinkedHashMap<>();

        map.put("ELECTRICAL_SOCKET", new Topic(
                t("Faulty socket, switch or tripping fuse", "خراب ساکٹ، سوئچ یا اُڑتا ہوا فیوز", "Kharab socket, switch ya urta hua fuse"),
                t("A loose connection or worn socket overheats and trips the fuse. Only low-risk replacement is safe at home.",
                        "ڈھیلا کنکشن یا پرانا ساکٹ گرم ہو کر فیوز اُڑاتا ہے۔ گھر پر صرف کم خطرہ والی تبدیلی محفوظ ہے۔",
                        "Dheela connection ya purana socket garam ho kar fuse urata hai. Ghar par sirf kam khatre wali tabdeeli safe hai."),
                List.of(
                        t("Switch off the main breaker and confirm the socket is dead with a tester.", "مرکزی بریکر بند کریں اور ٹیسٹر سے تصدیق کریں کہ ساکٹ میں بجلی نہیں۔", "Main breaker band karein aur tester se tasdeeq karein ke socket mein bijli nahi."),
                        t("Unscrew the face plate, photograph the wire positions, and loosen the terminals.", "پلیٹ کے اسکرو کھولیں، تاروں کی تصویر لیں اور ٹرمینلز ڈھیلے کریں۔", "Plate ke screw kholein, taron ki tasveer lein aur terminals dheelay karein."),
                        t("Fit the matching 13A socket/switch, tightening earth, live and neutral firmly.", "نئے 13A ساکٹ/سوئچ کو لگائیں اور ارتھ، لائیو اور نیوٹرل مضبوطی سے کس کر لگائیں۔", "Naye 13A socket/switch ko lagayein aur earth, live aur neutral mazbooti se kas lein."),
                        t("Refit the plate, restore power, and test with a small lamp before heavy appliances.", "پلیٹ واپس لگائیں، بجلی چالو کریں اور پہلے چھوٹے لیمپ سے ٹیسٹ کریں۔", "Plate wapas lagayein, bijli chalayein aur pehle chhote lamp se test karein."),
                        t("If the wire is brittle, warm, or the breaker trips again, stop and call an electrician.", "اگر تار پکی، گرم ہو یا بریکر دوبارہ اُڑے تو رک کر الیکٹریشن کو بلائیں۔", "Agar taar purani, garam ho ya breaker dobara ure to ruk kar electrician ko bulayein.")
                ),
                List.of(
                        new Part(t("13A socket or switch", "13 ایمپ ساکٹ یا سوئچ", "13A socket ya switch"), 350, 900, "1"),
                        new Part(t("Electrical tape / connector", "الیکٹریکل ٹیپ / کنیکٹر", "Electrical tape / connector"), 120, 300, "1"),
                        new Part(t("Fuse wire / MCB (if needed)", "فیوز تار / MCB (اگر ضرورت ہو)", "Fuse wire / MCB"), 250, 800, "1")
                ),
                List.of(t("Insulated screwdriver", "انسولیٹڈ اسکرو ڈرائیور", "Insulated screwdriver"),
                        t("Voltage tester", "وولٹیج ٹیسٹر", "Voltage tester"),
                        t("Wire stripper", "تار کاٹنے والا", "Wire stripper")),
                t("30–45 minutes", "۳۰–۴۵ منٹ", "30–45 minute"),
                t("Avoid overloading one extension board; have wiring inspected every 2–3 years.", "ایک ہی ایکسٹینشن بورڈ پر زیادہ بوجھ نہ ڈالیں؛ ہر ۲–۳ سال وائرنگ کی جانچ کروائیں۔", "Ek hi extension board par zyada bojh na dayein; har 2–3 saal wiring ki inspection karayein."),
                800, 1500));

                map.put("PLUMB_LEAKING_TAP", new Topic(
                t("Leaking tap or mixer", "ٹپتا ہوا نل یا مکسر", "Tipta hua nap ya mixer"),
                t("A worn rubber washer or ceramic cartridge lets water drip even when closed. One of the easiest home fixes.",
                        "پرانا ربڑ واشر یا کیریج بند ہونے کے باوجود پانی ٹپاتا ہے۔ یہ گھر پر آسان ترین مرمتوں میں سے ایک ہے۔",
                        "Purana rubber washer ya cartridge band hone ke bawajood pani tipta hai. Yeh ghar par aasaan tarin repairs mein se ek hai."),
                List.of(
                        t("Close the angle valve under the sink and open the tap to drain remaining water.", "سنک کے نیچے والا والو بند کریں اور بچا ہوا پانی نکالنے کے لیے نل کھولیں۔", "Sink ke neeche wala valve band karein aur bacha hua pani nikalne ke liye nap kholein."),
                        t("Unscrew the tap handle and lift out the old washer or cartridge.", "نل کا ہینڈل کھولیں اور پرانا واشر یا کیریج نکالیں۔", "Nap ka handle kholein aur purana washer ya cartridge nikalein."),
                        t("Clean mineral deposits from the seat with vinegar or a soft cloth.", "نل کے اندرونی حصے سے پتھری صاف کریں (سرکہ یا نرم کپڑے سے)۔", "Nap ke andar se pathri saaf karein (sirka ya narm kapde se)."),
                        t("Fit a new matching washer/cartridge, reassemble, and slowly reopen the valve.", "نئی Matching واشر/کیریج لگائیں، جوڑ کر والو آہستہ کھولیں۔", "Nayi washer/cartridge lagayein, jor kar valve aahista kholein."),
                        t("Wipe dry and watch for 2 minutes; if the body itself is cracked, replace the tap.", "خشک کر کے ۲ منٹ دیکھیں؛ اگر نل کا جسم پھٹا ہو تو پورا نل بدلیں۔", "Khushk kar ke 2 minute dekhein; agar nap ka jisson phata ho to poora nap badlein.")
                ),
                List.of(
                        new Part(t("Washer / ceramic cartridge", "واشر / سیرامک کیریج", "Washer / ceramic cartridge"), 200, 700, "1"),
                        new Part(t("PTFE tape", "PTFE ٹیپ", "PTFE tape"), 80, 180, "1"),
                        new Part(t("Full mixer tap (if replacing)", "مکمل مکسر نل (تبدیلی کے لیے)", "Full mixer tap"), 1500, 4500, "0–1")
                ),
                List.of(t("Adjustable spanner", "ایڈجسٹ اسپنر", "Adjustable spanner"),
                        t("Flat screwdriver", "فلیٹ اسکرو ڈرائیور", "Flat screwdriver"),
                        t("Towel / bucket", "تولیہ / بالٹی", "Towel / bucket")),
                t("20–40 minutes", "۲۰–۴۰ منٹ", "20–40 minute"),
                t("Do not overtighten the handle; install a simple water filter to reduce sediment wear.", "ہینڈل زیادہ سخت نہ کسیں؛ تلچھٹ کم کرنے کے لیے سادہ واٹر فلٹر لگائیں۔", "Handle zyada sakht na kasen; talchhat kam karne ke liye water filter lagayein."),
                700, 1500));

                map.put("PLUMB_BLOCKED_DRAIN", new Topic(
                t("Slow or blocked sink / floor drain", "سنک یا فرش کا نالا بند", "Sink ya floor ka nalla band"),
                t("Hair, grease and soap scum narrow the drain. A plunger or manual trap clean-out usually clears it.",
                        "بال، چکنائی اور صابن کی تہہ نالا بند کر دیتی ہے۔ پلنجر یا ٹریپ صاف کر کے عموماً کھل جاتا ہے۔",
                        "Baal, chiknai aur sabun ki tehat nalla band kar deti hai. Plunger ya trap saaf kar ke aksar khul jata hai."),
                List.of(
                        t("Stop using the drain and place a bucket underneath the sink trap.", "نالے کا استعمال روکیں اور سنک کے نیچے ٹریپ کے تھے بالٹی رکھیں۔", "Nalle ka istemal rokein aur neeche trap ke neeche bucket rakhein."),
                        t("Remove the grid/cover and pull out visible hair or debris with gloves.", "گرل/کور نکالیں اور دکھائی دینے والے بال یا کچرا دستانوں سے ہٹائیں۔", "Grill/cover nikalein aur dikhte baal ya kachra dastanon se hatayein."),
                        t("Use a plunger with 2–3 firm strokes while plugging the overflow hole.", "اوور فلو سوراخ بند کر کے پلنجر سے ۲–۳ مضبوط اسٹروک لگائیں۔", "Overflow hole band kar ke plunger se 2–3 mazboot stroke lagayein."),
                        t("If still slow, unscrew the U-trap, clean it in soapy water, and refit tightly.", "ابھی بھی سست ہو تو یو-ٹریپ کھول کر صابن کے پانی میں دھوئیں اور مضبوط لگائیں۔", "Abhi bhi slow ho to U-trap khol kar sabun ke pani mein dhoyein aur mazboot lagayein."),
                        t("Avoid harsh acid drain cleaners; if water backs up into other fittings, call a plumber.", "تیزابی کیمیکل نہ ڈالیں؛ اگر پانی دوسرے نالوں سے اُبھرے تو پلمبر کو بلائیں۔", "Tezabi chemical na dayein; agar pani doosre nalon se ubhrey to plumber ko bulayein.")
                ),
                List.of(
                        new Part(t("Rubber plunger", "ربڑ پلنجر", "Rubber plunger"), 450, 1200, "1"),
                        new Part(t("Drain cleaning gloves", "صفائی کے دستانے", "Cleaning gloves"), 200, 450, "1"),
                        new Part(t("Replacement trap / gasket", "ٹریپ / گاسکیٹ", "Trap / gasket"), 350, 900, "0–1")
                ),
                List.of(t("Plunger", "پلنجر", "Plunger"), t("Bucket", "بالٹی", "Bucket"), t("Rubber gloves", "ربڑ کے دستانے", "Rubber gloves")),
                t("25–45 minutes", "۲۵–۴۵ منٹ", "25–45 minute"),
                t("Fit a mesh strainer over the drain and pour a pot of hot water weekly to prevent grease buildup.", "نالے پر جالی لگائیں اور ہفتے میں ایک بار گرم پانی ڈال کر چکنائی نہ جمع ہونے دیں۔", "Nalle par jaali lagayein aur hafte mein ek baar garam pani dal kar chiknai na jam hone dein."),
                800, 1600));

                map.put("PLUMB_PIPE_LEAK", new Topic(
                t("Small pipe joint leak", "پائپ کے جوڑ سے چھوٹا لیک", "Pipe joint se chhota leak"),
                t("A dripping joint can often be resealed with PTFE tape or a clamp; a split pipe needs a plumber.",
                        "جوڑ سے ٹپکنے والا پانی اکثر PTFE ٹیپ یا کلمپ سے بند ہو جاتا ہے؛ پھٹے پائپ کے لیے پلمبر چاہیے۔",
                        "Joint se tipta pani aksar PTFE tape ya clamp se band ho jata hai; phate pipe ke liye plumber chahiye."),
                List.of(
                        t("Shut the main water valve and drain the line by opening the lowest tap.", "مرکزی پانی کا والو بند کریں اور نیچے والا نل کھول کر پائپ خالی کریں۔", "Main pani ka valve band karein aur neeche wala nap khol kar pipe khali karein."),
                        t("Dry the joint and mark the exact drip point.", "جوڑ کو خشک کریں اور ٹپکنے کی اصل جگہ نشان زد کریں۔", "Joint ko khushk karein aur drip point par nishan lagayein."),
                        t("For a threaded joint, undo it, wrap PTFE tape clockwise 3–4 times, and retighten.", "پیچ والے جوڑ کو کھولیں، PTFE ٹیپ گھڑی کی سمت ۳–۴ بار لپیٹیں اور واپس کسیں۔", "Threaded joint kholein, PTFE tape ghadi ki simt 3–4 baar liptein aur wapas kasen."),
                        t("For a pinhole on a straight run, fit a rubber pipe repair clamp and tighten evenly.", "سیدھے پائپ میں چھوٹے سوراخ پر ربڑ ریپئر کلمپ لگائیں اور برابر کسیں۔", "Seedhe pipe mein chhote surakh par rubber repair clamp lagayein aur barabar kasen."),
                        t("Restore water slowly and check for 10 minutes; replace a corroded section through a plumber.", "پانی آہستہ چالو کریں اور ۱۰ منٹ چیک کریں؛ زنگ خور حصہ پلمبر سے بدلوائیں۔", "Pani aahista chalayein aur 10 minute check karein; zang-khor hissa plumber se badlayein.")
                ),
                List.of(
                        new Part(t("PTFE tape", "PTFE ٹیپ", "PTFE tape"), 80, 180, "1"),
                        new Part(t("Rubber repair clamp", "ربڑ ریپئر کلمپ", "Rubber repair clamp"), 450, 1100, "1"),
                        new Part(t("Pipe compound / sealant", "پائپ سیلنٹ", "Pipe sealant"), 250, 600, "1")
                ),
                List.of(t("Adjustable spanner", "اسپنر", "Spanner"), t("Pipe wrench", "پائپ رنچ", "Pipe wrench"), t("Cloth", "کپڑا", "Cloth")),
                t("30–60 minutes", "۳۰–۶۰ منٹ", "30–60 minute"),
                t("Never use PVC tape on pressurised hot-water lines; inspect exposed pipes before winter freezes.", "گرم پانی کے دباؤ والی پائپ پر عام ٹیپ نہ لگائیں؛ سردیوں سے پہلے کھلی پائپیں چیک کریں۔", "Garam pani ki pipe par ordinary tape na lagayein; sardiyon se pehle khuli pipes check karein."),
                1000, 2200));

                map.put("SANITARY_TOILET", new Topic(
                t("Running toilet / weak flush", "ٹوائلٹ کا پانی رکنا نہیں / کمزور فلش", "Toilet ka pani na rukna / kamzor flush"),
                t("A warped flapper or misaligned float lets water run continuously into the bowl.",
                        "خراب فلیپر یا غلط سیٹ فلٹ کی وجہ سے پانی مسلسل ٹوائلٹ میں بہتا رہتا ہے۔",
                        "Kharab flapper ya galat float ki wajah se pani musalsal toilet mein behta rehta hai."),
                List.of(
                        t("Turn off the angle valve beside the toilet and flush once to empty the cistern.", "ٹوائلٹ کے پاس والا والو بند کریں اور ایک بار فلش کر کے ٹانک خالی کریں۔", "Toilet ke paas wala valve band karein aur ek baar flush kar ke tank khali karein."),
                        t("Lift the cistern lid and check whether the flapper seat is warped or dirty.", "ٹانک کا ڈھکن اٹھائیں اور فلیپر کی نشست دیکھیں کہ گندی یا ٹیڑھی تو نہیں۔", "Tank ka dhakkan uthayein aur flapper ki seat dekhein ke gandi ya tedhi to nahi."),
                        t("Clean the seat and replace the flapper if it does not seal flat.", "نشست صاف کریں؛ فلیپر سیدھا نہ بیٹھے تو نیا لگائیں۔", "Seat saaf karein; flapper seedha na baithe to naya lagayein."),
                        t("Adjust the float arm so water stops 2 cm below the overflow tube.", "فلٹ آرم ایڈجسٹ کریں تاکہ پانی اوور فلو ٹیوب سے ۲ سینٹی میٹر نیچے رکے۔", "Float arm adjust karein taake pani overflow tube se 2cm neeche ruke."),
                        t("Reopen the valve, flush twice, and listen for any continuing hiss.", "والو کھولیں، دو بار فلش کریں اور مسلسل آواز سنیں کہ پانی نہ بہے۔", "Valve kholein, do baar flush karein aur sunen ke pani na behey.")
                ),
                List.of(
                        new Part(t("Universal toilet flapper", "یونیورسل ٹوائلٹ فلیپر", "Universal toilet flapper"), 350, 900, "1"),
                        new Part(t("Cistern inlet valve (if needed)", "ٹانک ان لیٹ والو", "Cistern inlet valve"), 800, 1800, "0–1")
                ),
                List.of(t("Adjustable spanner", "اسپنر", "Spanner"), t("Sponge", "اسپنج", "Sponge")),
                t("25–45 minutes", "۲۵–۴۵ منٹ", "25–45 minute"),
                t("Drop a dye tablet in the cistern once a year to silently detect leaks.", "سال میں ایک بار ٹانک میں رنگ کی گولی ڈال کر خاموش لیک کا پتہ لگائیں۔", "Saal mein ek baar tank mein rang ki goli dal kar khamosh leak ka pata lagayein."),
                700, 1600));

                map.put("SANITARY_WASTE", new Topic(
                t("Bathroom odour / sanitation upkeep", "بیت الخلا کی بو / صفائی کا انتظام", "Bathroom ki bo / sanitation upkeep"),
                t("Odour usually comes from a dry floor trap, blocked vent, or built-up waste around the commode.",
                        "بو عموماً خشک فرش ٹریپ، بند وینٹ یا کمود کے ارد گرد جمع گندگی سے آتی ہے۔",
                        "Bo aksar khushk floor trap, band vent ya commode ke ird-gird jam gandagi se aati hai."),
                List.of(
                        t("Open windows or run the exhaust fan for 10 minutes to ventilate.", "کھڑکیاں کھولیں یا ایکس ہاسٹ فین ۱۰ منٹ چلائیں۔", "Khidiyan kholein ya exhaust fan 10 minute chalayein."),
                        t("Scrub the commode, floor drain and grout with a disinfectant approved for bathrooms.", "کمود، فرش نالا اور جوڑوں کو بیت الخلا کے محفوظ جراثیم کش سے صاف کریں۔", "Commode, floor nalla aur jodon ko safe disinfectant se saaf karein."),
                        t("Pour a bucket of clean water into any unused floor trap to restore its water seal.", "غیر استعمال شدہ فرش ٹریپ میں ایک بالٹی صاف پانی ڈال کر پانی کی مہر بحال کریں۔", "Ghair-estemal shuda floor trap mein ek bucket saaf pani dal kar water seal bahal karein."),
                        t("Seal the gap around the commode base with bathroom silicone if it has cracked.", "اگر کمود کے نیچے سلیکون پھٹا ہو تو باتھ روم سلیکون سے دوبارہ سیل کریں۔", "Agar commode ke neeche silicone phata ho to bathroom silicone se dobara seal karein."),
                        t("Dispose of waste in a covered bin and arrange regular municipal collection.", "کچرا ڈھکن والے ڈبے میں ڈالیں اور باقاعدہ کچرا اٹھائی کا انتظام کریں۔", "Kachra dhakkan wale dabbe mein dayein aur baqaida kachra uthai ka intezam karein.")
                ),
                List.of(
                        new Part(t("Bathroom disinfectant", "باتھ روم جراثیم کش", "Bathroom disinfectant"), 300, 800, "1"),
                        new Part(t("Silicone sealant", "سلیکون سیلنٹ", "Silicone sealant"), 250, 600, "1"),
                        new Part(t("Covered waste bin", "ڈھکن والا کچرا ڈبا", "Covered waste bin"), 800, 2000, "0–1")
                ),
                List.of(t("Scrubbing brush", "سکراب برش", "Scrubbing brush"), t("Bucket", "بالٹی", "Bucket"), t("Gloves", "دستانے", "Gloves")),
                t("30–50 minutes", "۳۰–۵۰ منٹ", "30–50 minute"),
                t("Clean drains weekly and keep the bathroom vent unobstructed to prevent mould and smells.", "ہفتے میں نالے صاف کریں اور وینٹ کھلا رکھیں تاکہ پھپھوندی اور بو نہ پیدا ہو۔", "Hafte mein nalle saaf karein aur vent khula rakhein taake phaphundi aur bo na paida ho."),
                500, 1200));

                map.put("APPLIANCE_HEATER", new Topic(
                t("Geyser / water heater not heating", "گیزر / واٹر ہیٹر گرم نہیں کرتا", "Geyser / water heater garam nahi karta"),
                t("A tripped thermal cut-out, sediment on the element, or low gas pressure can stop heating. Check simple resets only.",
                        "تھرمل کٹ آؤٹ، ہیٹنگ عنصر پر تلچھٹ یا کم گیس دباؤ گرمی روک سکتا ہے۔ صرف سادہ ری سیٹ خود چیک کریں۔",
                        "Thermal cut-out, element par talchhat ya kam gas pressure garami rok sakta hai. Sirf aasaan reset khud check karein."),
                List.of(
                        t("Switch off electricity / close the gas valve and let the unit cool completely.", "بجلی بند کریں / گیس والو بند کریں اور یونٹ کو مکمل ٹھنڈا ہونے دیں۔", "Bijli band karein / gas valve band karein aur unit ko thanda hone dein."),
                        t("Check the breaker and press the visible thermal reset button once.", "بریکر چیک کریں اور نظر آنے والا تھرمل ری سیٹ بٹن ایک بار دبائیں۔", "Breaker check karein aur thermal reset button ek baar dabayein."),
                        t("Inspect the inlet filter / shower head for scale and clean it gently.", "ان لیٹ فلٹر / شاور ہیڈ پر پتھری دیکھیں اور نرمی سے صاف کریں۔", "Inlet filter / shower head par pathri dekhein aur narmi se saaf karein."),
                        t("Confirm water flow is steady before switching on again.", "دوبارہ چالو کرنے سے پہلے پانی کا بہاؤ یکساں یقینی بنائیں۔", "Dobara chalane se pehle pani ka behao yaksaan yaqeeni banayein."),
                        t("If it still fails, or you smell gas, stop immediately and book a qualified technician.", "پھر بھی کام نہ کرے یا گیس کی بو آئے تو فوراً رک کر ماہر ٹیکنیشن سے بکنگ کریں۔", "Phir bhi kaam na kare ya gas ki bo aaye to foran ruk kar technician se booking karein.")
                ),
                List.of(
                        new Part(t("Thermal reset / thermostat (pro part)", "تھرمل ری سیٹ / تھرموسٹیٹ", "Thermal reset / thermostat"), 900, 2500, "0–1"),
                        new Part(t("Descaling solution", "ڈیسکیلنگ محلول", "Descaling solution"), 400, 1000, "1")
                ),
                List.of(t("Screwdriver", "اسکرو ڈرائیور", "Screwdriver"), t("Soft brush", "نرم برش", "Soft brush")),
                t("30–45 minutes", "۳۰–۴۵ منٹ", "30–45 minute"),
                t("Descale every 6 months and test the safety valve monthly; never cover the exhaust.", "ہر ۶ ماہ ڈیسکیل کریں اور ماہانہ سیفٹی والو ٹیسٹ کریں؛ ایکس ہاسٹ کبھی نہ ڈھانپیں۔", "Har 6 mahine descale karein aur mahana safety valve test karein; exhaust kabhi na dhapen."),
                1200, 2500));

                map.put("APPLIANCE_GENERAL", new Topic(
                t("Fridge, AC or washing machine fault", "فریج، اے سی یا واشنگ مشین کا مسئلہ", "Fridge, AC ya washing machine ka masla"),
                t("Many machines stop due to a tripped socket, clogged lint/filter, or blocked airflow. Basic checks are safe; internal repairs are not.",
                        "کئی مشینیں ساکٹ اُڑنے، فلٹر بند ہونے یا ہوا کی رکاوٹ کی وجہ سے بند ہو جاتی ہیں۔ بنیادی چیک محفوظ ہیں، اندرونی مرمت نہیں۔",
                        "Kai machines socket urne, filter band hone ya hawa ki rukawat se band ho jati hain. Basic checks safe hain, andaruni repair nahi."),
                List.of(
                        t("Unplug the appliance and wait 5 minutes before opening any cover.", "مشین کا پلگ نکالیں اور کور کھولنے سے پہلے ۵ منٹ انتظار کریں۔", "Appliance ka plug nikalein aur cover kholne se pehle 5 minute wait karein."),
                        t("Check the wall socket with another small device; inspect the power cord for damage.", "دوسرے چھوٹے آلے سے ساکٹ ٹیسٹ کریں اور پاور cord کو نقصان کے لیے دیکھیں۔", "Doosre chhote aale se socket test karein aur power cord dekhein."),
                        t("Clean the lint filter (washer), condenser coils (fridge) or air filter (AC).", "لنٹ فلٹر (واشر)، کنڈینسر کوئل (فریج) یا ائیر فلٹر (اے سی) صاف کریں۔", "Lint filter (washer), condenser coil (fridge) ya air filter (AC) saaf karein."),
                        t("Ensure 10 cm clearance around the appliance for airflow and refit filters dry.", "ہوا کے لیے آلے کے ارد گرد ۱۰ سینٹی میٹر جگہ چھوڑیں اور خشک فلٹر لگائیں۔", "Hawa ke liye ird-gird 10cm jagah chhorein aur khushk filter lagayein."),
                        t("If the motor hums, leaks water, or trips power again, book an authorised technician.", "اگر موٹر گونجے، پانی لیک کرے یا بجلی دوبارہ اُڑائے تو ماہر ٹیکنیشن سے بکنگ کریں۔", "Agar motor goonjay, pani leak kare ya bijli dobara uraye to technician se booking karein.")
                ),
                List.of(
                        new Part(t("Replacement air/lint filter", "ائیر / لنٹ فلٹر", "Air / lint filter"), 500, 1800, "0–1"),
                        new Part(t("Coil cleaning brush", "کوئل صاف کرنے والا برش", "Coil cleaning brush"), 250, 600, "1")
                ),
                List.of(t("Screwdriver", "اسکرو ڈرائیور", "Screwdriver"), t("Soft brush / vacuum", "نرم برش / ویکیوم", "Soft brush / vacuum")),
                t("30–60 minutes", "۳۰–۶۰ منٹ", "30–60 minute"),
                t("Clean filters monthly and stabilise voltage for large appliances to protect the compressor.", "ماہانہ فلٹر صاف کریں اور بڑے آلات کے لیے وولٹیج اسٹیبلائزر لگائیں۔", "Mahana filter saaf karein aur bare aalat ke liye voltage stabiliser lagayein."),
                1500, 3500));

                map.put("ELECTRICAL_LIGHT_FAN", new Topic(
                t("Flickering light or ceiling fan not starting", "جھپکتی لائٹ یا پنکھا نہ چلنا", "Jhapkti light ya fan na chalna"),
                t("Loose bulb holders, a weak starter/capacitor, or a poor connection are common causes. Switch off power before touching fittings.",
                        "ڈھیلا ہولڈر، کمزور اسٹارٹر/کیپیسٹر یا ڈھیلا کنکشن عام وجوہات ہیں۔ فکسچر چھونے سے پہلے بجلی بند کریں۔",
                        "Dheela holder, kamzor starter/capacitor ya dheela connection aam wajahain hain. Fixture chhone se pehle bijli band karein."),
                List.of(
                        t("Switch off the breaker for that room and confirm with a tester.", "اُس کمرے کا بریکر بند کریں اور ٹیسٹر سے تصدیق کریں۔", "Us kamre ka breaker band karein aur tester se tasdeeq karein."),
                        t("For a light: tighten the bulb gently and check the holder contacts for corrosion.", "لائٹ کے لیے: بلب آہستہ کسیں اور ہولڈر کے کانٹیکٹ چیک کریں۔", "Light ke liye: bulb aahista kasen aur holder ke contact check karein."),
                        t("For a fan: clean dust from blades and confirm the regulator is on a high setting.", "پنکھے کے لیے: بلیڈوں کی دھول صاف کریں اور ریگولیٹر تیز پر رکھیں۔", "Fan ke liye: blades ki dhool saaf karein aur regulator tez par rakhein."),
                        t("If the fan hums but does not spin, the capacitor is likely weak and needs replacement.", "اگر پنکھا گونجے مگر گھومے نہ تو کیپیسٹر کمزور ہے اور بدلنا ہوگا۔", "Agar fan goonjay magar ghume na to capacitor kamzor hai aur badelna hoga."),
                        t("Replace holder/capacitor only after confirming ratings; otherwise call an electrician.", "صرف درست ریٹنگ تصدیق کر کے ہولڈر/کیپیسٹر بدلیں؛ ورنہ الیکٹریشن کو بلائیں۔", "Sirf correct rating tasdeeq kar ke holder/capacitor badlein; warna electrician ko bulayein.")
                ),
                List.of(
                        new Part(t("Bulb holder", "بلب ہولڈر", "Bulb holder"), 180, 450, "0–1"),
                        new Part(t("Fan capacitor (2.5–4 µF)", "پنکھا کیپیسٹر", "Fan capacitor"), 300, 750, "0–1")
                ),
                List.of(t("Insulated screwdriver", "انسولیٹڈ اسکرو ڈرائیور", "Insulated screwdriver"),
                        t("Voltage tester", "وولٹیج ٹیسٹر", "Voltage tester"), t("Step stool", "سیڑھی", "Step stool")),
                t("25–45 minutes", "۲۵–۴۵ منٹ", "25–45 minute"),
                t("Tighten ceiling fan mounting bolts every year and avoid switching fans on/off rapidly.", "ہر سال پنکھے کے بولٹ کسیں اور پنکھا بار بار آن/آف نہ کریں۔", "Har saal fan ke bolts kasen aur fan bar bar on/off na karein."),
                700, 1500));

                map.put("CIVIL_MINOR_REPAIR", new Topic(
                t("Hairline wall crack or flaking paint", "دیوار کی باریک درار یا پینٹ اُڑنا", "Deewar ki bariik darar ya paint udhna"),
                t("Superficial cracks and damp flakes can be patched after the source of moisture is fixed. Deep or widening cracks need a civil engineer.",
                        "نمی کا ذریعہ ختم کرنے کے بعد سطحی دراریں اور پینٹ بھرے جا سکتے ہیں۔ گہری یا بڑھتی درار کے لیے انجینئر چاہیے۔",
                        "Nami ka zariya khatam karne ke baad satahi dararein aur paint bhare ja sakte hain. Gehri ya barhti darar ke liye engineer chahiye."),
                List.of(
                        t("Check for a roof or pipe leak above the crack and fix that first.", "درار کے اوپر چھت یا پائپ کا لیک چیک کریں اور پہلے وہ ٹھیک کریں۔", "Darar ke upar chhat ya pipe ka leak check karein aur pehle woh theek karein."),
                        t("Brush away loose paint and dust; let the surface dry completely.", "ڈھیلا پینٹ اور دھول برش سے ہٹائیں؛ سطح مکمل خشک ہونے دیں۔", "Dheela paint aur dhool brush se hatayein; satah mukammal khushk hone dein."),
                        t("Fill hairline cracks with ready-mix wall putty using a putty knife.", "باریک دراروں میں ریڈی میکس وال پٹی پٹی چاقو سے بھریں۔", "Bariik dararon mein ready-mix wall putty se bharein."),
                        t("Sand smooth once dry and apply one primer coat followed by two paint coats.", "خشک ہونے پر ہموار سینڈ کریں، پھر ایک پرائمر اور دو پینٹ کوٹ لگائیں۔", "Khushk hone par smooth sand karein, phir ek primer aur do paint coat lagayein."),
                        t("If the crack widens, sounds hollow, or water keeps seeping, call a professional.", "اگر درار چوڑی ہو، آواز کھوکھلی لگے یا پانی آتا رہے تو ماہر سے رابطہ کریں۔", "Agar darar chaudi ho, awaz khokhli lage ya pani aata rahe to professional se rabta karein.")
                ),
                List.of(
                        new Part(t("Wall putty (1 kg)", "وال پٹی (۱ کلو)", "Wall putty (1 kg)"), 300, 650, "1"),
                        new Part(t("Primer + interior paint (small tin)", "پرائمر + پینٹ (چھوٹا ڈبا)", "Primer + paint"), 1200, 3000, "1")
                ),
                List.of(t("Putty knife", "پٹی چاقو", "Putty knife"), t("Sandpaper", "سینڈ پیپر", "Sandpaper"), t("Paint roller", "پینٹ رولر", "Paint roller")),
                t("2–3 hours (plus drying)", "۲–۳ گھنٹے (خشک ہونے سمیت)", "2–3 ghante (drying ke saath)"),
                t("Keep roof gutters clear and repaint exterior walls before the monsoon to stop damp cracks.", "برسات سے پہلے چھت کے نالے صاف کریں اور بیرونی دیواریں دوبارہ پینٹ کریں۔", "Barsat se pehle chhat ke nalle saaf karein aur beerooni deewarein dobara paint karein."),
                1500, 3500));

                map.put("CLEANING_GENERAL", new Topic(
                t("Deep home cleaning / mould / pests", "گھر کی گہری صفائی / پھپھوندی / کیڑے", "Ghar ki gehri safai / phaphundi / keere"),
                t("Ventilation, targeted cleaning and sealed food/waste storage resolve most routine hygiene issues safely.",
                        "ہوا کی آمد، نشانہ بنائی گئی صفائی اور کھانے/کچرے کو بند رکھنے سے اکثر صفائی کے مسئلے محفوظ طریقے سے حل ہو جاتے ہیں۔",
                        "Hawa ki aamad, targeted safai aur khana/kachra band rakhne se aksar masle safe tareeqe se hal ho jate hain."),
                List.of(
                        t("Open windows and run fans to reduce indoor humidity.", "کھڑکیاں کھولیں اور پنکھے چلا کر indoor نمی کم کریں۔", "Khidiyan kholein aur fans chala kar humidity kam karein."),
                        t("Remove visible mould with a damp cloth and bathroom-safe disinfectant (never mix bleach with acids).", "پھپھوندی گیلے کپڑے اور محفوظ جراثیم کش سے صاف کریں (بلیچ اور تیزاب کبھی نہ ملاں)۔", "Phaphundi geelay kapde aur safe disinfectant se saaf karein (bleach aur tezab kabhi na milayein)."),
                        t("Store food in sealed containers and empty bins daily.", "کھانا بند ڈبوں میں رکھیں اور کچرا روز خالی کریں۔", "Khana band dabbon mein rakhein aur kachra roz khali karein."),
                        t("Seal wall/floor gaps where insects enter and fix persistently damp corners.", "کیڑوں کے داخلے کے سوراخ بند کریں اور ہمیشہ گیلے کونے خشک کریں۔", "Keeron ke andar ke surakh band karein aur hamesha geelay kone khushk karein."),
                        t("For a large infestation, book a licensed pest-control provider instead of spraying strong chemicals yourself.", "بڑے حملے کے لیے خود تیز کیمیکل چھڑکنے کے بجائے لائسنس یافتہ فراہم کنندہ سے بکنگ کریں۔", "Bare hamle ke liye khud tez chemical chhirakne ke bajaye licensed provider se booking karein.")
                ),
                List.of(
                        new Part(t("Disinfectant / cleaner", "جراثیم کش / کلینر", "Disinfectant / cleaner"), 350, 900, "1"),
                        new Part(t("Sealed storage boxes", "بند اسٹوریج ڈبے", "Sealed storage boxes"), 800, 2000, "0–2")
                ),
                List.of(t("Microfibre cloths", "مائیکرو فائبر کپڑے", "Microfibre cloths"), t("Scrub brush", "سکراب برش", "Scrub brush"), t("Gloves", "دستانے", "Gloves")),
                t("1–2 hours", "۱–۲ گھنٹے", "1–2 ghante"),
                t("Ventilate daily, fix leaks promptly, and keep drains covered to discourage pests.", "روزانہ ہوا دیں، لیک فوراً ٹھیک کریں اور نالے ڈھانپ کر رکھیں۔", "Rozana hawa dein, leak foran theek karein aur nalle dhap kar rakhein."),
                1000, 2200));

        map.put("GENERAL_HOME", new Topic(
                t("General home maintenance check", "گھر کی عام دیکھ بھال", "Ghar ki aam dekh-bhaal"),
                t("Describe the exact symptom (drip, noise, smell, location) for a sharper plan, or start with this safe inspection.",
                        "زیادہ درست منصوبے کے لیے علامت (ٹپکنا، آواز، بو، جگہ) بتائیں، یا اس محفوظ معائنے سے شروع کریں۔",
                        "Zyada durust plane ke liye alamat (tiptna, awaz, bo, jagah) batayein, ya is safe inspection se shuru karein."),
                List.of(
                        t("Note the exact location and when the problem started or gets worse.", "مسئلے کی اصل جگہ اور شروع ہونے کا وقت لکھیں۔", "Masle ki jagah aur shuru hone ka waqt likhein."),
                        t("Check visible supply points: switches, taps, valves, drains and roof outlets.", "نظر آنے والے سوئچ، نل، والو، نالے اور چھت کے آؤٹ لیٹ چیک کریں۔", "Nazar aane wale switch, nap, valve, nalle aur chhat ke outlet check karein."),
                        t("Take a clear photo before making any change so a professional can see the original state.", "کوئی تبدیلی کرنے سے پہلے واضح تصویر لیں تاکہ ماہر اصل حالت دیکھ سکے۔", "Koi tabdeeli karne se pehle clear tasveer lein."),
                        t("Try only low-risk tightening/cleaning; never open live panels or cut main lines.", "صرف کم خطرہ والی صفائی/کسائی کریں؛ زندہ پینل یا مرکزی لائنیں نہ کھولیں۔", "Sirf kam khatre wali safai/kasai karein; live panel ya main line na kholein."),
                        t("Pick a verified approved provider from the marketplace if the fault persists.", "مسئلہ برقرار رہے تو مارکیٹ پلیس سے تصدیق شدہ فراہم کنندہ منتخب کریں۔", "Masla barqarar rahe to marketplace se verified provider chunen.")
                ),
                List.of(
                        new Part(t("Basic consumables (tape / sealant)", "بنیادی سامان (ٹیپ / سیلنٹ)", "Basic consumables"), 200, 700, "1")
                ),
                List.of(t("Flashlight", "ٹارچ", "Torch"), t("Adjustable spanner", "اسپنر", "Spanner"), t("Gloves", "دستانے", "Gloves")),
                t("15–30 minutes", "۱۵–۳۰ منٹ", "15–30 minute"),
                t("Keep a small home toolkit and save your approved provider's contact number for emergencies.", "گھر میں چھوٹا ٹول کٹ رکھیں اور ایمرجنسی کے لیے تصدیق شدہ فراہم کنندہ کا نمبر محفوظ کریں۔", "Ghar mein chhota tool kit rakhein aur emergency ke liye approved provider ka number save karein."),
                500, 1200));

        return map;
    }

    private static final Map<ListingCategory, String> CATEGORY_FALLBACK = Map.of(
            ListingCategory.ELECTRICAL, "ELECTRICAL_LIGHT_FAN",
            ListingCategory.PLUMBING, "PLUMB_PIPE_LEAK",
            ListingCategory.SANITARY, "SANITARY_WASTE",
            ListingCategory.APPLIANCE, "APPLIANCE_GENERAL",
            ListingCategory.CIVIL, "CIVIL_MINOR_REPAIR",
            ListingCategory.CLEANING, "CLEANING_GENERAL",
            ListingCategory.GENERAL, "GENERAL_HOME"
    );

    private static String pickTopicKey(String lower, ListingCategory category) {
        if (category == ListingCategory.ELECTRICAL) {
            if (containsAny(lower, "socket", "switch", "fuse", "breaker", "mcb", "ups", "inverter", "trip",
                    "ساکٹ", "سوئچ", "فیوز")) return "ELECTRICAL_SOCKET";
            return "ELECTRICAL_LIGHT_FAN";
        }
        if (category == ListingCategory.PLUMBING) {
            if (containsAny(lower, "tap", "faucet", "mixer", "نل", "ٹونٹی", "nap", "nal", "nalka", "tonti", "tipta", "tapak")) return "PLUMB_LEAKING_TAP";
            if (containsAny(lower, "drain", "blocked", "clog", "sink", "نالا", "بند", "nalla")) return "PLUMB_BLOCKED_DRAIN";
            return "PLUMB_PIPE_LEAK";
        }
        if (category == ListingCategory.SANITARY) {
            if (containsAny(lower, "toilet", "commode", "flush", "cistern", "ٹوائلٹ", "کمود")) return "SANITARY_TOILET";
            return "SANITARY_WASTE";
        }
        if (category == ListingCategory.APPLIANCE) {
            if (containsAny(lower, "geyser", "heater", "گیزر", "ہیٹر")) return "APPLIANCE_HEATER";
            return "APPLIANCE_GENERAL";
        }
        if (category == ListingCategory.CIVIL) return "CIVIL_MINOR_REPAIR";
        if (category == ListingCategory.CLEANING) return "CLEANING_GENERAL";
        return "GENERAL_HOME";
    }

    private static boolean containsAny(String lower, String... needles) {
        for (String n : needles) if (lower.contains(n)) return true;
        return false;
    }

    /** Topics that must never be attempted DIY — heating/gas appliances need a qualified technician. */
    private static final Set<String> PROFESSIONAL_TOPICS = Set.of("APPLIANCE_HEATER");

    /** Core entry point: returns a localized, safe, costed solution plan. */
    public Advice advise(String issue, String categoryHint, String languageHint) {
        String issueText = issue == null ? "" : issue.trim();
        String lang = resolveLanguage(languageHint, issueText);
        ListingCategory category = categoryHint == null || categoryHint.isBlank()
                || "AUTO".equalsIgnoreCase(categoryHint)
                ? detectCategory(issueText) : ListingCategory.from(categoryHint);
        if (isDangerous(issueText, category)) {
            Advice a = DANGEROUS_ADVICE;
            return new Advice(lang, category, a.topicKey, a.diyAllowed, a.title, a.warning, a.diagnosis,
                    a.steps, a.parts, a.tools, a.time, a.prevention, a.laborMin, a.laborMax);
        }
        String key = pickTopicKey(issueText.toLowerCase(Locale.ROOT), category);
        Topic topic = TOPICS.getOrDefault(key, TOPICS.get(CATEGORY_FALLBACK.getOrDefault(category, "GENERAL_HOME")));
        boolean diyAllowed = !PROFESSIONAL_TOPICS.contains(key);
        return new Advice(lang, category, key, diyAllowed, topic.title,
                diyAllowed ? SAFE_WARNING : SAFETY_WARNING, topic.diagnosis,
                topic.steps, topic.parts, topic.tools, topic.time, topic.prevention,
                topic.laborMin(), topic.laborMax());
    }

    /** Convenience wrapper for the API layer. */
    public Map<String, Object> adviseAsMap(String issue, String categoryHint, String languageHint,
                                           List<ServiceListing> approved) {
        Advice advice = advise(issue, categoryHint, languageHint);
        List<ServiceListing> matches = matchListings(advice.category(), approved, 4);
        return advice.toMap(matches);
    }
}
