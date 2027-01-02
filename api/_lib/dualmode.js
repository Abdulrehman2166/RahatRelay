/**
 * Year-round dual-mode core for the serverless deployment (parity with the Java backend):
 * - Name-based role-aware greeting
 * - Offline trilingual Home Issue Advisor (EN / اردو / Roman Urdu) + PKR estimates
 * - Provider listing approval RBAC + atomic home-service booking
 * - Grounded Rahat AI intake & Coordinator Copilot
 */
import { appendAudit } from "./db.js";

const CATEGORIES = new Set(["ELECTRICAL", "PLUMBING", "SANITARY", "APPLIANCE", "CIVIL", "CLEANING", "GENERAL"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireName(raw) {
  const name = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) {
    throw new Error("Name must be between 2 and 60 characters.");
  }
  if (/[\u0000-\u001f\u007f<>\"]/.test(name)) {
    throw new Error("Name contains unsupported characters.");
  }
  return name;
}

export function displayNameFor(username, displayName) {
  if (displayName && String(displayName).trim()) return String(displayName).trim().replace(/\s+/g, " ");
  const raw = String(username ?? "Guest").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!raw) return "Friend";
  return raw.split(/\s+/).map((part) => {
    const clean = part.replace(/[0-9]+$/, "") || part;
    return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
  }).join(" ");
}

const ROLE_SUBTITLES = {
  RESIDENT: ["Tell me what you need — home repairs, a trusted local provider, or flood relief.",
    "گھر کی مرمت، مقامی سروس فراہم کنندہ یا سیلاب کی امداد — بتائیے آپ کو کیا چاہیے؟"],
  PROVIDER: ["Your provider desk is ready — publish services and manage incoming bookings.",
    "آپ کا فراہم کنندہ پورٹل تیار ہے — اپنی خدمات شائع کریں اور بکنگ سنبھالیں۔"],
  COORDINATOR: ["Your command desk is live — triage requests, dispatch teams and check the field.",
    "کمانڈ ڈیسک فعال ہے — درخواستیں دیکھیں، ٹیمیں بھیجیں اور صورتحال چیک کریں۔"],
  VOLUNTEER: ["Ready to help — review open assignments and relief runs in your area.",
    "مدد کے لیے تیار — اپنے علاقے کی درخواستیں اور ریلیف کام دیکھیں۔"],
  DONOR: ["Thank you for giving — track donations and see where supplies are needed.",
    "آپ کے تعاون کا شکریہ — عطیات اور ضرورتوں کو ٹریک کریں۔"],
  SHELTER_MANAGER: ["Shelter view — claim available supplies and keep families safe.",
    "پناہ گاہ کا ڈیسک — دستیاب سامان حاصل کریں اور خاندانوں کو محفوظ رکھیں۔"],
  AUDITOR: ["Audit view — verify the ledger and review every logged action.",
    "آڈٹ ویو — لیجر کی تصدیق کریں اور تمام لاگ شدہ اقدامات دیکھیں۔"],
  ADMIN: ["Administrator desk — approve providers, oversee relief and manage access.",
    "ایڈمن ڈیسک — فراہم کنندگان کی منظوری، امداد اور رسائی کا انتظام کریں۔"],
  AGENCY_ADMIN: ["Administrator desk — approve providers, oversee relief and manage access.",
    "ایڈمن ڈیسک — فراہم کنندگان کی منظوری، امداد اور رسائی کا انتظام کریں۔"],
  SUPER_ADMIN: ["Administrator desk — approve providers, oversee relief and manage access.",
    "ایڈمن ڈیسک — فراہم کنندگان کی منظوری، امداد اور رسائی کا انتظام کریں۔"]
};

export function greetingFor(user) {
  const name = displayNameFor(user.username, user.display_name || user.displayName);
  const [subtitle, urduSubtitle] = ROLE_SUBTITLES[user.role] || ["How can I help you today?", "آج میں آپ کی کیا مدد کر سکتا ہوں؟"];
  return {
    displayName: name,
    greeting: `Assalam-o-Alaikum, ${name}!`,
    urduGreeting: `السلام علیکم، ${name}!`,
    subtitle,
    urduSubtitle,
    role: user.role
  };
}

// -------------------- Home Advisor --------------------
const T = (en, ur, roman) => ({ en, ur, roman_urdu: roman });
const P = (name, min, max, qty = "1") => ({ name, minPkr: min, maxPkr: max, qty });
const txt = (value, lang) => (typeof value === "string" ? value : (value?.[lang] ?? value?.en ?? ""));

const URDU_SCRIPT = /[\u0600-\u06FF]/;
const ROMAN_URDU = /\b(pani|paani|bijli|madad|ghar|kamra|nap|nal|nalka|tonti|motar|motor|mistri|nalla|tipta|tiptay|tapak|tapka|urta|urte|safai|ganda|chhat|deewar|diwar|kaam|karna|chahiye|zaroorat|hai|hain|mein|main|aur|se|par|pe|ke|ki|ka|kitna|paisay|kharcha|kaise|theek|garam|thanda|batao|ammi|ami|abbu|abu|bimar|beemar|dawai|dawa|khana|khanay|roti|rashan|afraad|afrad|log|ghus|bhar|phans|phas|doob|kashti|pul|masjid|changari|karant|jhatka|badbu|seelan|darar)\b/i;

export function resolveLanguage(requested, text) {
  const r = String(requested ?? "").trim().toLowerCase();
  if (r === "ur" || r === "urdu") return "ur";
  if (["roman", "roman-ur", "roman_urdu", "roman urdu"].includes(r)) return "roman_urdu";
  if (["en", "english"].includes(r)) return "en";
  if (URDU_SCRIPT.test(String(text ?? ""))) return "ur";
  if (ROMAN_URDU.test(String(text ?? ""))) return "roman_urdu";
  return "en";
}

const CATEGORY_WORDS = {
  ELECTRICAL: ["electric", "electrical", "light", "bulb", "fan", "socket", "switch", "wire", "wiring", "breaker", "mcb", "fuse", "power", "short", "spark", "ups", "inverter", "voltage", "stabilizer", "بجلی", "لائٹ", "پنکھا", "ساکٹ", "سوئچ", "تار", "فیوز", "bijli", "pankha", "taar", "fan", "bulb", "socket", "switch", "fuse", "ups", "inverter"],
  PLUMBING: ["tap", "faucet", "pipe", "leak", "water", "sink", "drain", "motor", "pump", "booster", "shower", "نل", "ٹونٹی", "پائپ", "پانی", "لیک", "نالا", "موٹر", "ٹپک", "nap", "nal", "nalka", "tonti", "tapak", "tipta", "pani", "paani", "pipe", "leak", "nalla", "motar", "motor", "pump"],
  SANITARY: ["toilet", "commode", "flush", "sewer", "septic", "sanitary", "garbage", "waste", "bathroom", "washroom", "smell", "ٹوائلٹ", "کمود", "فلش", "سیور", "گندا", "صفائی", "بیت الخلا", "بدبو", "toilet", "commode", "flush", "sewer", "ganda", "safai", "badbu"],
  APPLIANCE: ["fridge", "refrigerator", "washing machine", "washer", "air conditioner", "ac", "geyser", "water heater", "heater", "microwave", "oven", "tv", "freezer", "فریج", "واشنگ", "اے سی", "گیزر", "ہیٹر", "چولہا", "fridge", "washing", "geyser", "heater", "chulha"],
  CIVIL: ["wall", "crack", "plaster", "tile", "paint", "roof", "ceiling", "concrete", "floor", "door", "lock", "hinge", "wood", "carpenter", "دیوار", "درار", "چھت", "پلستر", "ٹائل", "پینٹ", "سیمنٹ", "دراز", "تالا", "deewar", "darar", "seelan", "chhat", "tile", "paint", "door", "lock"],
  CLEANING: ["clean", "cleaning", "dust", "mold", "mould", "pest", "insect", "cockroach", "termite", "صفائی", "گندگی", "کیڑے", "دھول", "پھپھوندی", "safai", "keere", "phaphundi", "dust", "mold"]
};

const DANGEROUS_WORDS = [
  "spark", "sparking", "burning", "burn", "fire", "smoke", "smell of gas", "gas leak", "gas",
  "electrocution", "electric shock", "shock", "high voltage", "transformer", "main panel",
  "distribution board", "exposed wire", "bare wire", "live wire", "water in socket", "short circuit",
  "breaker keeps tripping", "tripping", "fuse keeps blowing", "sewer backup", "sewage overflow",
  "wall collapse", "collapsing", "structural", "ceiling falling",
  "چنگاری", "آگ", "جلی", "جلنا", "گیس", "گیس کی بو", "کرنٹ", "شارٹ", "دھواں", "دیوار گر", "چھت گر", "سیور اُبلا", "ننگی تار",
  "changari", "chingari", "aag", "jali", "gas ki bo", "gas ki boo", "current", "karant", "jhatka", "dhuan", "deewar gir", "chhat gir", "nangi taar"
];

export function detectCategory(issue) {
  const lower = String(issue ?? "").toLowerCase();
  let best = "GENERAL", hits = 0;
  for (const [category, words] of Object.entries(CATEGORY_WORDS)) {
    const count = words.filter((w) => lower.includes(w)).length;
    if (count > hits) { hits = count; best = category; }
  }
  return best;
}

export function isDangerous(issue) {
  const lower = String(issue ?? "").toLowerCase();
  return DANGEROUS_WORDS.some((w) => lower.includes(w));
}

const SAFETY_WARNING = T(
  "STOP: This is not a safe DIY repair. Turn off the main supply if safe to do so, keep water and hands away from electricity, evacuate the room if there is fire, gas or structural danger, and call a qualified professional or emergency service immediately.",
  "رکیں: یہ خود کرنے کے لیے محفوظ مرمت نہیں ہے۔ اگر محفوظ ہو تو مرکزی بجلی/پانی بند کریں، پانی اور ہاتھ بجلی سے دور رکھیں، آگ/گیس/دیوار گرنے کے خطرے پر کمرہ چھوڑ دیں اور فوراً ماہر یا ایمرجنسی سروس کو بلائیں۔",
  "RUKEN: Yeh khud karne ke liye safe nahi hai. Agar safe ho to main supply band karein, pani aur hath bijli se door rakhein, aag/gas/deewar girne ke khatre par kamra chhor dein aur foran qualified professional ya emergency service ko bulayein."
);
const SAFE_WARNING = T(
  "Safe to attempt with basic tools. Turn off the relevant supply first. If the problem involves live wiring, gas, or heavy water damage, stop and book a verified professional.",
  "بنیادی اوزاروں کے ساتھ خود کرنا محفوظ ہے۔ پہلے متعلقہ بجلی یا پانی بند کریں۔ لائیو تار، گیس یا زیادہ پانی کے مسئلے پر رُک کر تصدیق شدہ ماہر سے بکنگ کریں۔",
  "Basic tools ke saath khud karna safe hai. Pehle mutaliqa bijli ya pani band karein. Agar live wire, gas ya zyada pani ka masla ho to ruk kar verified professional se booking karein."
);

const TOPICS = {
  ELECTRICAL_SOCKET: {
    match: ["socket", "switch", "fuse", "outlet", "breaker", "mcb", "ups", "inverter", "trip", "ساکٹ", "سوئچ", "فیوز", "socket", "switch", "fuse", "breaker"],
    title: T("Faulty socket, switch or tripping fuse", "خراب ساکٹ، سوئچ یا اُڑتا ہوا فیوز", "Kharab socket, switch ya urta hua fuse"),
    diagnosis: T("A loose connection or worn socket overheats and trips the fuse. Only low-risk replacement is safe at home.",
      "ڈھیلا کنکشن یا پرانا ساکٹ گرم ہو کر فیوز اُڑاتا ہے۔ گھر پر صرف کم خطرے والی تبدیلی محفوظ ہے۔",
      "Dheela connection ya purana socket garam ho kar fuse urata hai. Ghar par sirf kam khatre wali tabdeeli safe hai."),
    steps: [
      T("Switch off the main breaker and confirm the socket is dead with a tester.", "مرکزی breaker بند کریں اور tester سے تصدیق کریں کہ ساکٹ میں بجلی نہیں۔", "Main breaker band karein aur tester se tasdeeq karein ke socket mein bijli nahi."),
      T("Unscrew the face plate, photograph the wire positions, and loosen the terminals.", "پلیٹ کے پیچ کھolein، تاروں کی تصویر لیں اور terminals ڈھیلے کریں۔", "Plate ke screw kholein, taron ki tasveer lein aur terminals dheelay karein."),
      T("Fit the matching 13A socket/switch, tightening earth, live and neutral firmly.", "13A ساکٹ/سوئچ لگائیں اور earth, live, neutral مضبوطی سے کس لیں۔", "Naye 13A socket/switch ko lagayein aur earth, live aur neutral mazbooti se kas lein."),
      T("Refit the plate, restore power, and test with a small lamp before heavy appliances.", "پلیٹ واپس لگائیں، بجلی چلائیں اور پہلے چھوٹے لیمپ سے ٹیسٹ کریں۔", "Plate wapas lagayein, bijli chalayein aur pehle chhote lamp se test karein."),
      T("If the wire is brittle, warm, or the breaker trips again, stop and call an electrician.", "اگر تار پُرانی/گرم ہو یا breaker دوبارہ اُڑے تو رُک کر electrician کو بلائیں۔", "Agar taar purani, garam ho ya breaker dobara ure to ruk kar electrician ko bulayein.")
    ],
    parts: [P(T("13A socket or switch", "13 ایمپ ساکٹ یا سوئچ", "13A socket ya switch"), 350, 900),
      P(T("Electrical tape / connector", "الیکٹریکل ٹیپ / کنیکٹر", "Electrical tape / connector"), 120, 300),
      P(T("Fuse wire / MCB (if needed)", "فیوز تار / MCB (اگر ضرورت ہو)", "Fuse wire / MCB"), 250, 800)],
    tools: [T("Insulated screwdriver", "انسولیٹڈ اسکرو ڈرائیور", "Insulated screwdriver"),
      T("Voltage tester", "وولٹیج ٹیسٹر", "Voltage tester"), T("Wire stripper", "تار کاٹنے والا", "Wire stripper")],
    time: T("30–45 minutes", "۳۰–۴۵ منٹ", "30–45 minute"),
    prevention: T("Avoid overloading one extension board; have wiring inspected every 2–3 years.",
      "ایک ہی ایکسٹینشن بورڈ پر زيادہ بوجھ نہ دیں؛ ہر ۲–۳ سال وائرنگ کی جانچ کرائیں۔",
      "Ek hi extension board par zyada bojh na dayein; har 2–3 saal wiring ki inspection karayein."),
    laborMin: 800, laborMax: 1500
  },
  ELECTRICAL_LIGHT_FAN: {
    match: ["fan", "light", "bulb", "tube light", "ceiling fan", "پنکھا", "لائٹ", "بلب", "fan", "light", "bulb"],
    title: T("Fan or light not working", "پنکھا یا لائٹ کام نہیں کر رہی", "Fan ya light kaam nahi kar rahi"),
    diagnosis: T("Usually a failed capacitor, bulb, or loose wiring at the ceiling rose.",
      "اکثر کیپیسٹر، بلب یا چھت کے روزر میں ڈھیلا کنکشن ہوتا ہے۔",
      "Aksar capacitor, bulb ya chhat ke rose mein dheela connection hota hai."),
    steps: [
      T("Switch off the breaker for that circuit before touching any fitting.", "کسی بھی فٹنگ کو چھونے سے پہلے اُس سرکٹ کا breaker بند کریں۔", "Breaker band karein aur fitting ko touch karne se pehle bijli band karein."),
      T("Test the bulb/tube with a known working holder to isolate the fault.", "بلب/ٹیوب کو کام کرتے ہولڈر پر آزما کر خرابی کی جگہ معلوم کریں۔", "Bulb ko doosre working holder par azma kar fault alag karein."),
      T("For a slow or humming fan, replace the matching capacitor rating with the help of an electrician.", "سست یا گونجتے پنکھے کے لیے درست ریٹنگ کا کیپیسٹر electrician کی مدد سے بدلیں۔", "Slow fan ke liye correct rating ka capacitor electrician se badlayein."),
      T("Tighten loose terminals only after confirming power is off; never splice live wires.", "بجلی بند ہونے کی تصدیق کے بعد ہی ڈھیلے ٹرمینل کس لیں؛ لائیو تار جوڑیں نہیں۔", "Bijli band hone ki tasdeeq ke baad hi terminals kasen; live wire na jodein."),
      T("If burning smell or sparks appear, stop immediately and call a professional.", "جلنے کی بو یا چنگاری نظر آئے تو فوراً رُک کر ماہر کو بلائیں۔", "Jalne ki bo ya changari ho to foran ruk kar professional ko bulayein.")
    ],
    parts: [P(T("LED bulb / tube", "ایل ای ڈی بلب / ٹیوب", "LED bulb / tube"), 350, 1400),
      P(T("Fan capacitor (if needed)", "پنکھا کیپیسٹر (اگر ضرورت ہو)", "Fan capacitor"), 250, 700),
      P(T("Wall switch / holder", "دیوار سوئچ / ہولڈر", "Wall switch / holder"), 150, 450)],
    tools: [T("Insulated screwdriver", "انسولیٹڈ اسکرو ڈرائیور", "Insulated screwdriver"),
      T("Voltage tester", "وولٹیج ٹیسٹر", "Voltage tester")],
    time: T("20–45 minutes", "۲۰–۴۵ منٹ", "20–45 minute"),
    prevention: T("Use surge-protected boards and clean fan blades every season.",
      "سرج محفوظ بورڈ استعمال کریں اور ہر موسم پنکھے صاف کریں۔",
      "Surge-protected board use karein aur har season fan blades saaf karein."),
    laborMin: 600, laborMax: 1400
  },
  PLUMB_LEAKING_TAP: {
    match: ["tap", "faucet", "mixer", "dripping", "نل", "ٹونٹی", "mixer", "tap", "tipta"],
    title: T("Leaking tap or mixer", "ٹپتا ہوا نل یا مکسر", "Tipta hua nap ya mixer"),
    diagnosis: T("A worn rubber washer or ceramic cartridge lets water drip even when closed. One of the easiest home fixes.",
      "پُرانا ربڑ واشر یا کیرامک کارٹریج بند ہونے کے باوجود پانی ٹپاتا ہے۔ گھر پر آسان ترین مرمتوں میں سے ایک ہے۔",
      "Purana rubber washer ya cartridge band hone ke bawajood pani tipta hai. Yeh ghar par aasaan tarin repairs mein se ek hai."),
    steps: [
      T("Close the angle valve under the sink and open the tap to drain remaining water.", "سنک کے نیچے والا والو بند کریں اور بچا ہوا پانی نکالنے کے لیے نل کھolein۔", "Sink ke neeche wala valve band karein aur bacha hua pani nikalne ke liye nap kholein."),
      T("Unscrew the tap handle and lift out the old washer or cartridge.", "نل کا ہینڈل کھول کر پرانا واشر یا کارٹریج نکالیں۔", "Nap ka handle kholein aur purana washer ya cartridge nikalein."),
      T("Clean mineral deposits from the seat with vinegar or a soft cloth.", "سیٹ سے پتھری سرکہ یا نرم کپڑے سے صاف کریں۔", "Seat se pathri sirka ya narm kapde se saaf karein."),
      T("Fit a new matching washer/cartridge, reassemble, and slowly reopen the valve.", "نئی washer/cartridge لگائیں، جوڑ کر والو آہستہ کھolein۔", "Nayi washer/cartridge lagayein, jor kar valve aahista kholein."),
      T("Wipe dry and watch for 2 minutes; if the body itself is cracked, replace the tap.", "خشک کر کے ۲ منٹ دیکھیں؛ اگر نل کا جسم پھٹا ہو تو پورا نل بدلیں۔", "Khushk kar ke 2 minute dekhein; agar nap ka jisson phata ho to poora nap badlein.")
    ],
    parts: [P(T("Washer / ceramic cartridge", "واشر / کیرامک کارٹریج", "Washer / ceramic cartridge"), 200, 700),
      P(T("PTFE tape", "PTFE ٹیپ", "PTFE tape"), 80, 180),
      P(T("Full mixer tap (if replacing)", "مکمل مکسر نل (بدلنے کی صورت میں)", "Full mixer tap"), 1500, 4500, "0–1")],
    tools: [T("Adjustable spanner", "ایڈجسٹ ایبل اسپینر", "Adjustable spanner"),
      T("Flat screwdriver", "فلیٹ اسکرو ڈرائیور", "Flat screwdriver"), T("Towel / bucket", "تولیہ / بالٹی", "Towel / bucket")],
    time: T("20–40 minutes", "۲۰–۴۰ منٹ", "20–40 minute"),
    prevention: T("Do not overtighten the handle; install a simple water filter to reduce sediment wear.",
      "ہینڈل زیادہ سخت نہ کسےں؛ تلچھٹ کم کرنے کے لیے واٹر فلٹر لگائیں۔",
      "Handle zyada sakht na kasen; water filter lagayein."),
    laborMin: 700, laborMax: 1500
  },
  PLUMB_BLOCKED_DRAIN: {
    match: ["drain", "blocked", "clog", "sink", "nalla", "نالا", "بند", "پائپ بند", "drain", "nalla"],
    title: T("Slow or blocked sink / floor drain", "سنک یا فرش کا نالا بند", "Sink ya floor ka nalla band"),
    diagnosis: T("Hair, grease and soap scum narrow the drain. A plunger or manual trap clean-out usually clears it.",
      "بال، چکنائی اور صابن کی تہہ نالا بند کر دیتی ہے۔ پلنجر یا ٹریپ صاف کر کے اکثر کھل جاتا ہے۔",
      "Baal, chiknai aur sabun ki tehat nalla band kar deti hai. Plunger ya trap saaf kar ke aksar khul jata hai."),
    steps: [
      T("Stop using the drain and place a bucket underneath the sink trap.", "نالے کا استعمال روکیں اور ٹریپ کے نیچے بالٹی رکھیں۔", "Nalle ka istemal rokein aur trap ke neeche bucket rakhein."),
      T("Remove the grid/cover and pull out visible hair or debris with gloves.", "جالی نکال کر دکھائی دینے والے بال یا کچرا دستانوں سے ہٹائیں۔", "Grill nikalein aur dikhte baal ya kachra dastanon se hatayein."),
      T("Use a plunger with 2–3 firm strokes while plugging the overflow hole.", "اوور فلو سوراخ بند کر کے پلنجر سے ۲–۳ مضبوط اسٹروک لگائیں۔", "Overflow hole band kar ke plunger se 2–3 mazboot stroke lagayein."),
      T("If still slow, unscrew the U-trap, clean it in soapy water, and refit tightly.", "اب بھی سست ہو تو U-trap کھول کر صابن کے پانی میں دھوئیں اور مضبوط لگائیں۔", "Abhi bhi slow ho to U-trap khol kar sabun ke pani mein dhoyein."),
      T("Avoid harsh acid drain cleaners; if water backs up into other fittings, call a plumber.", "تیزاب کیمیکل نہ ڈالیں؛ پانی دوسرے نالوں سے اُبھرے تو plumber کو بلائیں۔", "Tezabi chemical na dayein; pani doosre nalon se ubhrey to plumber ko bulayein.")
    ],
    parts: [P(T("Rubber plunger", "ربڑ پلنجر", "Rubber plunger"), 450, 1200),
      P(T("Drain cleaning gloves", "صفائی کے دستانے", "Cleaning gloves"), 200, 450),
      P(T("Replacement trap / gasket", "تبدیلی ٹریپ / گاسکٹ", "Trap / gasket"), 350, 900, "0–1")],
    tools: [T("Plunger", "پلنجر", "Plunger"), T("Bucket", "بالٹی", "Bucket"), T("Rubber gloves", "ربڑ دستانے", "Rubber gloves")],
    time: T("25–45 minutes", "۲۵–۴۵ منٹ", "25–45 minute"),
    prevention: T("Fit a mesh strainer over the drain and pour a pot of hot water weekly.",
      "نالے پر جالی لگائیں اور ہفتے میں ایک بار گرم پانی ڈالیں۔",
      "Nalle par jaali lagayein aur hafte mein ek baar garam pani dalayein."),
    laborMin: 800, laborMax: 1600
  },
  PLUMB_PIPE_LEAK: {
    match: ["pipe", "joint", "leak", "motor", "pump", "booster", "پائپ", "لیک", "موٹر", "joint", "pipe", "motor", "pump"],
    title: T("Small pipe joint leak", "پائپ کے جوڑ سے چھوٹا لیک", "Pipe joint se chhota leak"),
    diagnosis: T("A dripping joint can often be resealed with PTFE tape or a clamp; a split pipe needs a plumber.",
      "جوڑ سے ٹپتا پانی اکثر PTFE ٹیپ یا کلیمپ سے بند ہو جاتا ہے؛ پھٹے پائپ کے لیے plumber چاہیے۔",
      "Joint se tipta pani aksar PTFE tape ya clamp se band ho jata hai; phate pipe ke liye plumber chahiye."),
    steps: [
      T("Shut the main water valve and drain the line by opening the lowest tap.", "مرکزی پانی کا والو بند کریں اور نیچے والا نل کھول کر پائپ خالی کریں۔", "Main pani ka valve band karein aur neeche wala nap khol kar pipe khali karein."),
      T("Dry the joint and mark the exact drip point.", "جوڑ کو خشک کریں اور ٹپکنے کی جگہ نشان لگائیں۔", "Joint ko khushk karein aur drip point par nishan lagayein."),
      T("For a threaded joint, undo it, wrap PTFE tape clockwise 3–4 times, and retighten.", "تھریڈڈ جوڑ کھول کر PTFE ٹیپ گھڑی کی سمت ۳–۴ بار لپیٹیں اور واپس کس لیں۔", "Threaded joint kholein, PTFE tape 3–4 baar liptein aur wapas kasen."),
      T("For a pinhole on a straight run, fit a rubber pipe repair clamp and tighten evenly.", "سیدھے پائپ کے چھوٹے سوراخ پر ربڑ کلیمپ لگائیں اور برابر کس لیں۔", "Seedhe pipe par rubber repair clamp lagayein aur barabar kasen."),
      T("Restore water slowly and check for 10 minutes; replace a corroded section through a plumber.", "پانی آہستہ چلائیں اور ۱۰ منٹ چیک کریں؛ زنگ خور حصہ plumber سے بدلائیں۔", "Pani aahista chalayein aur 10 minute check karein; zang-khor hissa plumber se badlayein.")
    ],
    parts: [P(T("PTFE tape", "PTFE ٹیپ", "PTFE tape"), 80, 180),
      P(T("Rubber repair clamp", "ربڑ ریپئر کلیمپ", "Rubber repair clamp"), 450, 1100),
      P(T("Pipe compound / sealant", "پائپ سیلنٹ", "Pipe sealant"), 250, 600)],
    tools: [T("Adjustable spanner", "اسپینر", "Spanner"), T("Pipe wrench", "پائپ رنچ", "Pipe wrench"), T("Cloth", "کپڑا", "Cloth")],
    time: T("30–60 minutes", "۳۰–۶۰ منٹ", "30–60 minute"),
    prevention: T("Never use PVC tape on pressurised hot-water lines; inspect exposed pipes before winter.",
      "گرم پانی کی دباؤ والی پائپ پر عام ٹیپ نہ لگائیں؛ سردیوں سے پہلے پائپ چیک کریں۔",
      "Garam pani ki pipe par ordinary tape na lagayein; sardiyon se pehle pipes check karein."),
    laborMin: 1000, laborMax: 2200
  },
  SANITARY_TOILET: {
    match: ["toilet", "commode", "flush", "cistern", "ٹوائلٹ", "کمود", "فلش", "toilet", "flush"],
    title: T("Running toilet / weak flush", "ٹوائلٹ کا پانی نہ رُکنا / کمزور فلش", "Toilet ka pani na rukna / kamzor flush"),
    diagnosis: T("A warped flapper or misaligned float lets water run continuously into the bowl.",
      "خراب فلیپر یا غلط فلوٹ کی وجہ سے پانی مسلسل ٹوائلٹ میں بہتا رہتا ہے۔",
      "Kharab flapper ya galat float ki wajah se pani musalsal toilet mein behta rehta hai."),
    steps: [
      T("Turn off the angle valve beside the toilet and flush once to empty the cistern.", "ٹوائلٹ کے پاس والو بند کریں اور ایک بار فلش کر کے ٹینک خالی کریں۔", "Toilet ka valve band karein aur ek baar flush kar ke tank khali karein."),
      T("Lift the cistern lid and check whether the flapper seat is warped or dirty.", "ٹینک کا ڈھکن اٹھا کر فلیپر کی سیٹ چیک کریں۔", "Tank ka dhakkan uthayein aur flapper ki seat dekhein."),
      T("Clean the seat and replace the flapper if it does not seal flat.", "سیٹ صاف کریں؛ فلیپر سیدھا نہ بیٹھے تو نیا لگائیں۔", "Seat saaf karein; flapper seedha na baithe to naya lagayein."),
      T("Adjust the float arm so water stops 2 cm below the overflow tube.", "فلوٹ آرم ایڈجسٹ کریں تاکہ پانی اوور فلو سے ۲ سینٹی میٹر نیچے رُکے۔", "Float arm adjust karein taake pani overflow se 2cm neeche ruke."),
      T("If the ceramic bowl is cracked, stop and call a sanitary technician.", "اگر سیرامک پیالا پھٹا ہو تو رُک کر سینٹری ٹیکنیشن کو بلائیں۔", "Agar ceramic bowl phata ho to ruk kar sanitary technician ko bulayein.")
    ],
    parts: [P(T("Flapper valve", "فلیپر والو", "Flapper valve"), 300, 900),
      P(T("Float / fill valve", "فلوٹ / فل والو", "Float / fill valve"), 450, 1300),
      P(T("Silicone sealant", "سلیکون سیلنٹ", "Silicone sealant"), 250, 600)],
    tools: [T("Adjustable spanner", "اسپینر", "Spanner"), T("Sponge / cloth", "اسفنج / کپڑا", "Sponge / cloth")],
    time: T("25–50 minutes", "۲۵–۵۰ منٹ", "25–50 minute"),
    prevention: T("Avoid dropping harsh toilet blocks; check cistern parts yearly.",
      "تیزاب ٹوائلٹ بلاک نہ ڈالیں؛ سال میں ایک بار ٹینک کے پرزے چیک کریں۔",
      "Tezabi toilet blocks na dayein; saal mein ek baar tank check karein."),
    laborMin: 700, laborMax: 1600
  },
  SANITARY_WASTE: {
    match: ["garbage", "waste", "smell", "sewer", "sanitary", "گندا", "گندگی", "صفائی", "گند", "ganda", "safai"],
    title: T("Bathroom odour & waste hygiene", "بیت الخلا کی بدبو اور صفائی", "Bathroom odour aur safai"),
    diagnosis: T("Blocked floor gully, dry trap, or waste buildup causes smells and insects.",
      "بند فرش گلی، خشک ٹریپ یا کچرا جمع ہونے سے بدبو اور کیڑے پیدا ہوتے ہیں۔",
      "Blocked floor gully, dry trap ya kachra jam hone se bo aur keere paida hote hain."),
    steps: [
      T("Open windows and put on gloves and a mask before cleaning.", "صفائی سے پہلے کھڑکیاں کھولیں اور دستانے/ماسک پہنیں۔", "Windows kholein aur gloves/mask pehnein."),
      T("Remove solid waste into a sealed bag and clear the floor drain grill.", "ٹھوس کچرا بند تھیلے میں ڈالیں اور فرش نالے کی جالی صاف کریں۔", "Solid waste sealed bag mein dayein aur floor drain grill saaf karein."),
      T("Pour a bucket of water into unused drains to refill the water seal.", "غیر استعمال شدہ نالوں میں ایک بالٹی پانی ڈال کر واٹر سیل بحال کریں۔", "Unused drains mein bucket pani dal kar water seal bahal karein."),
      T("Scrub tiles with a mild disinfectant; never mix bleach with acid or ammonia.", "ہلکے ڈس انفیکٹنٹ سے ٹائلیں رگڑیں؛ بلیچ کو تیزاب کے ساتھ ہرگز نہ ملائیں۔", "Mild disinfectant se tiles ragged; bleach ko acid ke saath na milayein."),
      T("If sewage overflows or gully is blocked, stop and call a sanitary professional.", "اگر سیور اُبھرے یا گلی بند ہو تو رُک کر ماہر کو بلائیں۔", "Agar sewer ubhrey to ruk kar sanitary professional ko bulayein.")
    ],
    parts: [P(T("Disinfectant / cleaner", "ڈس انفیکٹنٹ / کلینر", "Disinfectant / cleaner"), 250, 700),
      P(T("Drain mesh & gloves", "نالے کی جالی اور دستانے", "Drain mesh & gloves"), 200, 600),
      P(T("Sealed waste bags", "بند کچرے کے تھیلے", "Waste bags"), 150, 400)],
    tools: [T("Scrub brush", "رگڑنے والا برش", "Scrub brush"), T("Bucket", "بالٹی", "Bucket"), T("Gloves & mask", "دستانے اور ماسک", "Gloves & mask")],
    time: T("30–60 minutes", "۳۰–۶۰ منٹ", "30–60 minute"),
    prevention: T("Never mix cleaning chemicals; keep drain strainers clean weekly.",
      "صفائی کے کیمیکل کبھی نہ ملائیں؛ ہفتے میں نالے کی جالی صاف رکھیں۔",
      "Cleaning chemicals kabhi na milayein; hafte mein drain jaali saaf rakhein."),
    laborMin: 600, laborMax: 1500
  },
  APPLIANCE_HEATER: {
    match: ["geyser", "heater", "water heater", "گیزر", "ہیٹر", "geyser", "heater"],
    title: T("Geyser or water heater problem", "گیزر یا واٹر ہیٹر کی خرابی", "Geyser ya water heater ka masla"),
    diagnosis: T("Sedema buildup, a tripped thermostat, or a faulty element reduces heating; gas smell is an emergency.",
      "تلچھٹ جمع، ٹرپ شدہ تھرموسٹیٹ یا خراب عنصر حرارت کم کرتا ہے؛ گیس کی بو ایمرجنسی ہے۔",
      "Sedema, tripped thermostat ya kharab element heating kam karta hai; gas ki bo emergency hai."),
    steps: [
      T("Switch off power and close the water inlet before opening any cover.", "کسی کور کو کھولنے سے پہلے بجلی بند کریں اور پانی کا ان لیٹ بند کریں۔", "Bijli aur pani band karein aur tabhi cover kholein."),
      T("Check the thermostat reset only on a cool, dry unit following the manual.", "صرف ٹھنڈے اور خشک یونٹ پر مینوئل کے مطابق تھرموسٹیٹ ری سیٹ چیک کریں۔", "Sirf thanday unit par manual ke mutabiq thermostat reset check karein."),
      T("Flush sediment through the drain valve if the manual allows it.", "مینوئل کی اجازت ہو تو ڈرین والو سے تلچھٹ نکالیں۔", "Manual ki ijazat ho to drain valve se talchhat nikalein."),
      T("Do not open the heating element or gas line yourself.", "ہیٹنگ عنصر یا گیس لائن خود نہ کھolein۔", "Heating element ya gas line khud na kholein."),
      T("Book a trained appliance technician for element, thermostat or gas-valve repair.", "عنصر، تھرموسٹیٹ یا گیس والو کی مرمت کے لیے تربیت یافتہ ٹیکنیشن سے بکنگ کریں۔", "Technician se booking karein.")
    ],
    parts: [P(T("Heating element (pro installed)", "ہیٹنگ عنصر (ماہر کے ذریعے)", "Heating element"), 1200, 3500, "0–1"),
      P(T("Thermostat (pro installed)", "تھرموسٹیٹ (ماہر کے ذریعے)", "Thermostat"), 800, 2200, "0–1"),
      P(T("Safety valve", "سیفٹی والو", "Safety valve"), 400, 1200, "0–1")],
    tools: [T("Insulated screwdriver", "انسولیٹڈ اسکرو ڈرائیور", "Insulated screwdriver"), T("Bucket", "بالٹی", "Bucket")],
    time: T("45–90 minutes (technician)", "۴۵–۹۰ منٹ (ٹیکنیشن)", "45–90 minute"),
    prevention: T("Descale every 6–12 months and test the safety valve regularly.",
      "ہر ۶–۱۲ ماہ ڈیسکیل کریں اور سیفٹی والو باقاعدہ ٹیسٹ کریں۔",
      "Har 6–12 mahine descale karein aur safety valve test karein."),
    laborMin: 1200, laborMax: 2600
  },
  APPLIANCE_GENERAL: {
    match: ["fridge", "washing", "machine", "ac", "microwave", "oven", "tv", "appliance", "فریج", "واشنگ", "اے سی", "fridge", "washing", "ac"],
    title: T("Fridge, AC or washing machine service", "فریج، اے سی یا واشنگ مشین کی سروس", "Fridge, AC ya washing machine service"),
    diagnosis: T("Dirty filters, clogged drain lines, or worn parts cause poor cooling or drainage.",
      "گندے فلٹر، بند ڈرین لائنیاں یا پُرانے پرزے ٹھنڈک/پانی کی نکاسی متاثر کرتے ہیں۔",
      "Gande filter, band drain lines ya purane parze cooling/drainage affect karte hain."),
    steps: [
      T("Unplug the appliance before any inspection.", "کسی بھی جانچ سے پہلے آلے کا پلگ نکالیں۔", "Inspection se pehle appliance ka plug nikalein."),
      T("Clean washable lint/dust filters and wipe door seals.", "دھونے کے قابل فلٹر صاف کریں اور دروازے کی ربڑ پونچھیں۔", "Filter saaf karein aur door seals ponchhein."),
      T("Clear visible lint from the washer drain pump filter with a shallow towel underneath.", "نیچے تولیہ رکھ کر واشر کے ڈرین پمپ فلٹر سے واضح لِنٹ ہٹائیں۔", "Towel rakh kar washer drain pump filter se lint hatayein."),
      T("Level the machine to reduce vibration and check that vents are unobstructed.", "کمپن کم کرنے کے لیے مشین کو برابر رکھیں اور وینٹ بند نہ ہونے دیں۔", "Machine level karein aur vents khule rakhein."),
      T("For refrigerant, motor or compressor faults, always book a certified technician.", "ریفریجرنٹ، موٹر یا کمپریسر کے لیے ہمیشہ تصدیق شدہ ٹیکنیشن کو بلائیں۔", "Compressor/motor ke liye certified technician ko bulayein.")
    ],
    parts: [P(T("Replacement filter / seal", "تبدیلی فلٹر / سیل", "Filter / seal"), 400, 1500, "0–1"),
      P(T("Cleaning brush / detergent", "صفائی برش / ڈٹرجنٹ", "Cleaning brush / detergent"), 200, 600),
      P(T("Spare part (if required)", "اضافی پرزہ (اگر ضرورت ہو)", "Spare part"), 800, 3500, "0–1")],
    tools: [T("Screwdriver", "اسکرو ڈرائیور", "Screwdriver"), T("Shallow tray / towel", "چپٹی ٹرے / تولیہ", "Tray / towel")],
    time: T("30–60 minutes", "۳۰–۶۰ منٹ", "30–60 minute"),
    prevention: T("Clean filters monthly and leave appliance doors slightly open to prevent mould.",
      "ماہانہ فلٹر صاف کریں اور دروازے تھوڑا کھلا رکھ کر پھپھوندی سے بچیں۔",
      "Mahana filter saaf karein aur door thora khula rakhein."),
    laborMin: 1000, laborMax: 2200
  },
  CIVIL_MINOR_REPAIR: {
    match: ["wall", "crack", "plaster", "tile", "paint", "roof", "ceiling", "door", "lock", "hinge", "wood", "دیوار", "درار", "پلستر", "ٹائل", "پینٹ", "دراز", "تالا", "deewar", "chhat", "door", "lock"],
    title: T("Small wall crack or paint touch-up", "دیوار کی چھوٹی درار یا پینٹ کی مرمت", "Wall ki chhoti darar ya paint touch-up"),
    diagnosis: T("Hairline shrinkage cracks and damp patches can be patched; wide or growing cracks need a structural check.",
      "باریک درار اور نم کے دھبے پیچ کیے جا سکتے ہیں؛ چوڑی یا بڑھتی درار کے لیے ماہر کی جانچ ضروری ہے۔",
      "Barik darar aur nam ke dhabbe patch kiye ja sakte hain; chaudi darar ke liye structural check chahiye."),
    steps: [
      T("Clean loose dust and check whether the crack is still growing or leaking water.", "ڈھیلی گرد صاف کریں اور دیکھیں کہ درار بڑھ تو نہیں رہی یا پانی تو نہیں آ رہا۔", "Dust saaf karein aur check karein ke darar barh ya pani to nahi aa raha."),
      T("For a hairline dry crack, widen slightly and fill with interior wall putty using a putty knife.", "خشک باریک درار میں انڈور وال پٹی بھریں۔", "Dry hairline crack mein wall putty bharein."),
      T("Sand smooth once dry, apply primer and two thin coats of matching paint.", "خشک ہونے پر ہموار ریگڑیں، پرائمر اور دو پتلے کوٹ لگائیں۔", "Dry hone par sand karein, primer aur do patle coats lagayein."),
      T("For damp patches, fix the leaking pipe or roof first, otherwise paint will peel again.", "نم کے دھبے کے لیے پہلے پائپ/چھت کا لیک ٹھیک کریں ورنہ پینٹ اُبھل جائے گا۔", "Nam ke liye pehle leak theek karein warna paint ubhal jayega."),
      T("If the crack is wide, diagonal, or the wall sounds hollow, stop and call a civil professional.", "درار چوڑی/ترچھی ہو یا دیوار کھوکھلی لگے تو رُک کر ماہر کو بلائیں۔", "Darar chaudi ho ya deewar khokhli lage to professional ko bulayein.")
    ],
    parts: [P(T("Wall putty (1 kg)", "وال پٹی (۱ کلو)", "Wall putty 1kg"), 250, 600),
      P(T("Primer (small tin)", "پرائمر (چھوٹا ڈبہ)", "Primer"), 600, 1600),
      P(T("Interior paint (1 kg)", "انڈور پینٹ (۱ کلو)", "Interior paint 1kg"), 900, 2600)],
    tools: [T("Putty knife", "پٹی چاقو", "Putty knife"), T("Sandpaper", "ریگم کاغذ", "Sandpaper"), T("Paint roller / brush", "رولر / برش", "Roller / brush")],
    time: T("1–3 hours (plus drying)", "۱–۳ گھنٹے (خشک ہونے سمیت)", "1–3 hours plus drying"),
    prevention: T("Keep roof drainage clear and fix leaks immediately to prevent damp cracks.",
      "چھت کے نالے صاف رکھیں اور لیک فوراً ٹھیک کریں۔",
      "Chhat ke nalle saaf rakhein aur leak foran theek karein."),
    laborMin: 1500, laborMax: 3500
  },
  CLEANING_GENERAL: {
    match: ["clean", "dust", "mold", "mould", "pest", "insect", "cockroach", "termite", "صفائی", "کیڑے", "دھول", "safai", "keere"],
    title: T("Home deep cleaning & pest control", "گھر کی گہری صفائی اور کیڑوں کا خاتمہ", "Ghar ki gehri safai aur pest control"),
    diagnosis: T("Dust, moisture and food residue attract mould and insects. Safe cleaning first, then targeted treatment.",
      "دھول، نمی اور کھانے کے بچے پھپھوندی اور کیڑوں کو بلاتے ہیں۔ پہلے محفوظ صفائی، پھر ہدفی علاج۔",
      "Dust, nam aur khanay ke bache keere aur phaphundi ko blate hain. Pehle safai, phir targeted treatment."),
    steps: [
      T("Ventilate rooms, wear gloves and keep children/pets away from treated areas.", "کمرے ہوا دار کریں، دستانے پہنیں اور بچوں/پالتو جانوروں کو دور رکھیں۔", "Rooms hawa dar karein, gloves pehnein aur bachon ko door rakhein."),
      T("Remove debris and wash hard surfaces with mild detergent, then dry completely.", "کچرا ہٹائیں، سخت سطحوں کو ہلکے ڈٹرجنٹ سے دھوئیں اور مکمل خشک کریں۔", "Kachra hatayein, surfaces dhoyein aur poora khushk karein."),
      T("For mould, scrub with diluted vinegar or a labelled mould remover (never mix chemicals).", "پھپھوندی کے لیے پتلا سرکہ یا لیبل والا کلینر استعمال کریں (کیمیکل نہ ملائیں)۔", "Mould ke liye patla sirka ya labelled cleaner use karein; chemicals na milayein."),
      T("Seal food containers and fix dripping taps to remove pest attractants.", "کھانے کے ڈبے بند کریں اور ٹپتے نل ٹھیک کریں۔", "Khanay ke dabe band karein aur tiptay nap theek karein."),
      T("For cockroaches, termites or large infestations, book a licensed pest-control provider.", "کاکروچ، دیمک یا بڑے حملے کے لیے لائسنس یافتہ فراہم کنندہ سے بکنگ کریں۔", "Termite ya bade infestation ke liye licensed provider se booking karein.")
    ],
    parts: [P(T("Mild detergent / disinfectant", "ہلکا ڈٹرجنٹ / ڈس انفیکٹنٹ", "Detergent / disinfectant"), 250, 700),
      P(T("Gloves, mask & cloths", "دستانے، ماسک اور کپڑے", "Gloves, mask & cloths"), 300, 800),
      P(T("Labelled pest gel (if needed)", "لیبل والا پیسٹ جیل (اگر ضرورت ہو)", "Pest gel"), 400, 1200, "0–1")],
    tools: [T("Scrub brush", "برش", "Scrub brush"), T("Bucket & mop", "بالٹی اور موپ", "Bucket & mop"), T("Spray bottle", "اسپرے بوتل", "Spray bottle")],
    time: T("1–3 hours", "۱–۳ گھنٹے", "1–3 hours"),
    prevention: T("Keep kitchen dry, take out rubbish daily, and inspect drains and corners monthly.",
      "باورچی خانہ خشک رکھیں، روزانہ کچرا نکالیں اور ماہانہ کونے چیک کریں۔",
      "Kitchen khushk rakhein, rozana kachra nikalein aur mahana corners check karein."),
    laborMin: 800, laborMax: 2000
  },
  GENERAL_HOME: {
    match: [],
    title: T("General home maintenance guidance", "عام گھریلو مرمت کی رہنمائی", "General home maintenance guidance"),
    diagnosis: T("Describe the exact symptom for a tailored plan, or pick a category above. For safety-critical faults, always call a professional.",
      "درست منصوبے کے لیے علامت بتائیں یا اوپر سے زمرہ منتخب کریں۔ خطرناک خرابیوں پر ہمیشہ ماہر کو بلائیں۔",
      "Tailored plan ke liye alamat batayein ya upar se category chunein. Khatarnaak masle par hamesha professional ko bulayein."),
    steps: [
      T("Identify the affected system (electricity, water, drainage, appliance, structure) and note when it started.",
        "متاثرہ نظام (بجلی، پانی، نالا، آلہ، دیوار) اور مسئلے کا آغاز نوٹ کریں۔",
        "Mutaliqa system aur masle ka aghaz note karein."),
      T("Isolate the supply only if you can do so safely; never work on live electricity or gas.",
        "صرف محفوظ ہو تو متعلقہ سپلائی بند کریں؛ لائیو بجلی یا گیس پر کام نہ کریں۔",
        "Safe ho to supply band karein; live bijli ya gas par kaam na karein."),
      T("Take a clear photo and compare with the curated guides in Home Help.",
        "واضح تصویر لیں اور Home Help کی رہنمائی سے موازنہ کریں۔",
        "Clear tasveer lein aur Home Help guides se muqabla karein."),
      T("Use the PKR estimate and book an approved local provider for anything beyond a simple DIY task.",
        "سادہ DIY سے آگے کے کام کے لیے PKR تخمینہ دیکھ کر تصدیق شدہ مقامی فراہم کنندہ سے بکنگ کریں۔",
        "Simple DIY se aage ke liye PKR estimate dekh kar approved provider se booking karein.")
    ],
    parts: [P(T("Basic consumables (as diagnosed)", "بنیادی مواد (تشخیص کے مطابق)", "Basic consumables"), 200, 1200, "0–1")],
    tools: [T("Basic hand tools", "بنیادی ہاتھ کے اوزار", "Basic hand tools"), T("Torch / tester", "ٹارچ / ٹیسٹر", "Torch / tester")],
    time: T("Varies by issue", "مسئلے کے مطابق", "Varies by issue"),
    prevention: T("Inspect wiring, pipes and roof drainage twice a year before monsoon season.",
      "مانسون سے پہلے سال میں دو بار وائرنگ، پائپ اور چھت کے نالے چیک کریں۔",
      "Monsoon se pehle saal mein do baar wiring, pipes aur chhat check karein."),
    laborMin: 600, laborMax: 1800
  }
};

/** Topics that must never be attempted DIY — heating/gas appliances need a qualified technician. */
const PROFESSIONAL_TOPICS = new Set(["APPLIANCE_HEATER"]);

function pickTopic(issue, category) {
  const lower = String(issue ?? "").toLowerCase();
  let best = null, bestScore = 0;
  for (const [key, topic] of Object.entries(TOPICS)) {
    if (key === "GENERAL_HOME") continue;
    const score = topic.match.filter((w) => lower.includes(w)).length;
    if (score > bestScore) { bestScore = score; best = key; }
  }
  if (best) return best;
  if (category === "ELECTRICAL") return "ELECTRICAL_SOCKET";
  if (category === "PLUMBING") return "PLUMB_LEAKING_TAP";
  if (category === "SANITARY") return "SANITARY_TOILET";
  if (category === "APPLIANCE") return "APPLIANCE_GENERAL";
  if (category === "CIVIL") return "CIVIL_MINOR_REPAIR";
  if (category === "CLEANING") return "CLEANING_GENERAL";
  return "GENERAL_HOME";
}

export function listingRowToJson(row) {
  return {
    id: row.id,
    providerUsername: row.provider_username,
    providerName: row.provider_name,
    category: row.category,
    title: row.title,
    description: row.description,
    area: row.area,
    phone: row.phone,
    pkrMin: Number(row.pkr_min),
    pkrMax: Number(row.pkr_max),
    status: row.status,
    createdAt: row.created_at
  };
}

export function homeBookingRowToJson(row) {
  return {
    id: row.id,
    listingId: row.listing_id,
    listingTitle: row.listing_title || "",
    providerUsername: row.provider_username || "",
    providerName: row.provider_name || "",
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email || "",
    issue: row.issue,
    address: row.address,
    preferredTime: row.preferred_time || "",
    estimatedPkrMin: Number(row.estimated_pkr_min || 0),
    estimatedPkrMax: Number(row.estimated_pkr_max || 0),
    status: row.status,
    createdAt: row.created_at
  };
}

export async function buildAdvice(db, issue, requestedCategory, requestedLanguage) {
  const language = resolveLanguage(requestedLanguage, issue);
  const category = requestedCategory && CATEGORIES.has(String(requestedCategory).toUpperCase())
    ? String(requestedCategory).toUpperCase() : detectCategory(issue);
  const dangerous = isDangerous(issue) && category !== "GENERAL";
  const key = dangerous ? "EMERGENCY" : pickTopic(issue, category);

  if (dangerous) {
    const approved = (await db.queryAll("SELECT * FROM service_listings WHERE status='APPROVED'"))
      .map(listingRowToJson);
    const emergencySteps = [
      T("Switch off the main breaker / water valve only if you can reach it safely.",
        "محفوظ ہو تو مرکزی breaker / پانی کا والو بند کریں۔",
        "Agar safe ho to main breaker / pani ka valve band karein."),
      T("Keep children and elderly away; do not touch wet switches or cables.",
        "بچوں اور بزرگوں کو دور رکھیں؛ گیلے سوئچ/کیبلز کو ہاتھ نہ لگائیں۔",
        "Bachon aur buzurgon ko door rakhein; geelay switch ya cables ko hath na lagayein."),
      T("If there is smoke, gas smell or falling debris, leave the area and alert neighbours.",
        "دھواں، گیس کی بو یا گرتے ملبے کی صورت میں علاقہ چھوڑ کر پڑوسیوں کو آگاہ کریں۔",
        "Dhuan, gas ki bo ya girte malebe par ilaqa chhor kar padosiyon ko agah karein."),
      T("Book a verified local professional from the listings below or call emergency services.",
        "نیچے دیے گئے تصدیق شدہ فراہم کنندہ سے بکنگ کریں یا ایمرجنسی سروس کو کال کریں۔",
        "Neeche diye gaye verified provider se booking karein ya emergency services ko call karein.")
    ];
    return {
      language, category, topic: "EMERGENCY", diyAllowed: false, safetyLevel: "CALL_PROFESSIONAL",
      title: txt(T("Safety first — call a professional", "حفاظت پہلے — ماہر کو بلائیں", "Safety pehle — professional ko bulayein"), language),
      warning: txt(SAFETY_WARNING, language),
      diagnosis: txt(T("The symptoms you described can cause fire, electrocution, flooding or structural injury. Do not open panels, joints or walls yourself.",
        "آپ کی بتائی گئی علامات آگ، کرنٹ، سیلاب یا دیوار گرنے کا خطرہ پیدا کر سکتی ہیں۔ پینل، جوڑ یا دیوار خود نہ کھolein۔",
        "Aap ne jis alamat ka zikr kiya hai woh aag, current, selab ya deewar girne ka khatra paida kar sakti hai. Panel ya deewar khud na kholein."), language),
      steps: emergencySteps.map((s) => ({ text: txt(s, language) })),
      parts: [], tools: [],
      timeEstimate: txt(T("Immediate — do not wait", "فوری — انتظار نہ کریں", "Foran — wait na karein"), language),
      prevention: txt(T("Schedule an annual safety inspection of wiring, gas lines and roof drainage.",
        "ہر سال وائرنگ، گیس لائن اور چھت کے نالوں کی حفاظتی جانچ کرائیں۔",
        "Har saal wiring, gas lines aur chhat ke nalon ki safety inspection karayein."), language),
      estimate: { currency: "PKR", partsMin: 0, partsMax: 0, laborMin: 0, laborMax: 0, totalMin: 0, totalMax: 0 },
      listings: approved.filter((l) => l.category === category).slice(0, 3)
    };
  }

  const topic = TOPICS[key] || TOPICS.GENERAL_HOME;
  const diyAllowed = !PROFESSIONAL_TOPICS.has(key);
  const partsMin = topic.parts.reduce((s, p) => s + p.minPkr, 0);
  const partsMax = topic.parts.reduce((s, p) => s + p.maxPkr, 0);
  const approved = (await db.queryAll("SELECT * FROM service_listings WHERE status='APPROVED' ORDER BY pkr_min ASC"))
    .map(listingRowToJson);
  const same = approved.filter((l) => l.category === category);
  const matched = (same.length ? same : approved).slice(0, 3);

  return {
    language, category, topic: key, diyAllowed, safetyLevel: diyAllowed ? "DIY_SAFE" : "CALL_PROFESSIONAL",
    title: txt(topic.title, language),
    warning: txt(diyAllowed ? SAFE_WARNING : SAFETY_WARNING, language),
    diagnosis: txt(topic.diagnosis, language),
    steps: topic.steps.map((s) => ({ text: txt(s, language) })),
    parts: topic.parts.map((p) => ({ name: txt(p.name, language), qty: p.qty, pkrMin: p.minPkr, pkrMax: p.maxPkr })),
    tools: topic.tools.map((t) => txt(t, language)),
    timeEstimate: txt(topic.time, language),
    prevention: txt(topic.prevention, language),
    estimate: {
      currency: "PKR", partsMin, partsMax,
      laborMin: topic.laborMin, laborMax: topic.laborMax,
      totalMin: partsMin + topic.laborMin, totalMax: partsMax + topic.laborMax
    },
    listings: matched
  };
}

/** Normalizes a Home Advisor result into the Rahat AI structured response schema. */
function solutionPlanFromAdvice(advice, safetyLevel) {
  const steps = (advice.steps || []).map((s) => (typeof s === "string" ? s : s.text));
  const parts = (advice.parts || []).map((p) => {
    const name = typeof p === "string" ? p : p.name;
    const lo = Number(p.pkrMin || 0);
    const hi = Number(p.pkrMax || 0);
    return hi > 0 ? `${name} (PKR ${lo}–${hi})` : name;
  });
  const estimate = advice.estimate || {};
  const totalMax = Number(estimate.totalMax || 0);
  const totalMin = Number(estimate.totalMin || 0);
  return {
    title: advice.title,
    category: advice.category,
    safetyLevel,
    diyAllowed: Boolean(advice.diyAllowed),
    diagnosis: advice.diagnosis,
    warning: advice.warning,
    whatToDoNow: steps[0] || advice.warning,
    howToSolve: steps,
    toolsAndParts: [...(advice.tools || []), ...parts],
    estimatedPkrRange: totalMax > 0 ? `PKR ${totalMin.toLocaleString("en-PK")} – ${totalMax.toLocaleString("en-PK")}` : null,
    estimate,
    timeEstimate: advice.timeEstimate,
    prevention: advice.prevention
  };
}

// -------------------- Grounded AI intake & copilot --------------------
export function extractIntakeSlots(message, current = {}) {
  const text = String(message ?? "")
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0));
  const lower = text.toLowerCase();
  const slots = { ...current };

  const sector = lower.match(/(?:sector|sec|ilaqa|block|سیکٹر)\s*[-:]?\s*([a-d]|1|2|3|4|اے|بی|سی|ڈی)/i);
  if (sector) {
    const t = sector[1].toUpperCase();
    slots.sector = t === "A" || t === "1" || t === "اے" ? "Sector A"
      : t === "B" || t === "2" || t === "بی" ? "Sector B"
      : t === "C" || t === "3" || t === "سی" ? "Sector C"
      : "Sector D";
  } else if (/\b(canal|nehar|nahar|govt school|sarkari school|riverbend|street 4)\b|نہر|سرکاری اسکول/i.test(text)) {
    slots.sector = "Sector A";
  } else if (/\b(gulshan|market bridge|riverbank|pul|depot)\b|گلشن|پل/i.test(text)) {
    slots.sector = "Sector B";
  } else if (/\b(north market|bakery|highland|bus stand|adda|clinic lane)\b|بیکری|بس اسٹینڈ/i.test(text)) {
    slots.sector = "Sector C";
  } else if (/\b(mosque|masjid|school road|east park|drainage|pumping)\b|مسجد/i.test(text)) {
    slots.sector = "Sector D";
  }

  const people = lower.match(/(\d+)\s*(people|persons|members|log|afraad|afrad|bande|aadmi|individual|لوگ|افراد|بندے|اشخاص)/i)
    || lower.match(/(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|ek|aik|do|teen|char|chaar|paanch|panch|chhe|che|saat|aath|nau|das|bees|ایک|دو|تین|چار|پانچ|چھ|سات|آٹھ|نو|دس)\s*(people|persons|members|log|afraad|afrad|bande|لوگ|افراد|بندے)/i);
  if (people) {
    const words = {
      one: 1, ek: 1, aik: 1, "ایک": 1, two: 2, do: 2, "دو": 2, three: 3, teen: 3, "تین": 3,
      four: 4, char: 4, chaar: 4, "چار": 4, five: 5, paanch: 5, panch: 5, "پانچ": 5,
      six: 6, chhe: 6, che: 6, "چھ": 6, seven: 7, saat: 7, "سات": 7,
      eight: 8, aath: 8, "آٹھ": 8, nine: 9, nau: 9, "نو": 9, ten: 10, das: 10, "دس": 10,
      eleven: 11, twelve: 12, fifteen: 15, twenty: 20, bees: 20
    };
    slots.householdSize = words[people[1]] || Number(people[1]);
  }
  const hasMedical = /medical|doctor|injur|pregnant|bleeding|insulin|fever|bimar|beemar|dawai|dawa|zakhmi|bukhar|hspatal|haspatal|دوا|دوائی|بیمار|زخمی|ہسپتال|حاملہ/i.test(lower);
  const hasFloodRescue = /trapped|rescue|boat|drown|rooftop|water rising|flood|ghus|bhar|doob|phans|phas|phanse|phansi|chhat|kashti|sailab|bachao|پانی بڑھ|پانی بھر|پانی گھر|پھنس|ڈوب|بچاؤ|کشتی|سیلاب|چھت/i.test(lower);
  const hasFood = /food|ration|roti|khana|khanay|khane|rashan|meal|milk|bhook|کھانا|راشن|خوراک|بھوک/i.test(lower);
  const hasWaterRequest = /water|pani|paani|drinking|پانی/i.test(lower);
  const hasShelter = /shelter|tent|camp|blanket|panah|khaima|tambu|kambal|پناہ|خیمہ|کیمپ/i.test(lower);

  if (hasMedical) slots.medicalFlag = true;
  if (hasFloodRescue) slots.needType = "RESCUE";
  else if (hasMedical) slots.needType = "MEDICAL";
  else if (hasFood) slots.needType = "FOOD";
  else if (hasWaterRequest) slots.needType = "WATER";
  else if (hasShelter) slots.needType = "RESCUE";

  if (/child|kid|baby|infant|bache|bachay|bachon|bacha|bachi|بچہ|بچے|بچوں/i.test(lower)) slots.childrenFlag = true;
  if (/elderly|elder|old|senior|buzurg|baba|ammi|ami|abbu|abu|dada|dadi|nana|nani|walid|walida|بزرگ|امی|ابو|دادا|دادی|نانا|نانی|والد/i.test(lower)) slots.elderlyFlag = true;

  const landmark = text.match(/(?:near|by|at|opposite|behind|ke paas|ke qareeb|ke samne|pul|masjid|mosque|school|chowk|gali|پاس|نزدیک|کے قریب|مسجد|پل|اسکول)\s*([^,.!?\n]{2,60})/i);
  if (landmark) slots.landmark = landmark[0].replace(/\b(?:sector|block)\s*[a-d1-4]\b/gi, "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (/sector\s*[a-d]/i.test(lower) && (!slots.landmark || slots.landmark.length < 3)) slots.landmark = `Near ${slots.sector}`;
  slots.notes = (slots.notes ? slots.notes + "; " : "") + text.slice(0, 160);
  return slots;
}

export function missingSlots(slots) {
  const missing = [];
  if (!slots.landmark) missing.push("landmark");
  if (!slots.sector) missing.push("sector");
  if (!Number(slots.householdSize)) missing.push("householdSize");
  if (!slots.needType) missing.push("needType");
  return missing;
}

export async function copilotAnswer(db, message) {
  const lower = String(message ?? "").toLowerCase();
  const [reqRows, resRows, donRows] = await Promise.all([
    db.queryAll("SELECT * FROM requests"),
    db.queryAll("SELECT * FROM resources"),
    db.queryAll("SELECT * FROM donations")
  ]);
  const boats = resRows.filter((r) => r.type === "BOAT");
  const freeBoats = boats.filter((r) => Number(r.available) === 1);
  const freeTeams = resRows.filter((r) => Number(r.available) === 1 && r.type !== "BOAT");
  const pending = reqRows.filter((r) => ["PENDING", "QUEUED_OFFLINE"].includes(r.status));
  const critical = reqRows.filter((r) => Number(r.priority_score || 0) >= 80 && ["PENDING", "QUEUED_OFFLINE", "ASSIGNED"].includes(r.status));
  const goodFood = donRows.filter((d) => d.category === "Food" && Number(d.remaining_boxes) > 0)
    .reduce((s, d) => s + Number(d.remaining_boxes), 0);

  if (/boat|fleet|vehicle|resource|team/i.test(lower)) {
    return `Fleet & supply snapshot: ${freeBoats.length} of ${boats.length} boats available (${freeTeams.length} other resources free). Relief stock holds ${goodFood} usable food boxes.`;
  }
  if (/urgent|critical|priority|triage/i.test(lower)) {
    const top = [...reqRows].sort((a, b) => Number(b.priority_score || 0) - Number(a.priority_score || 0)).slice(0, 3);
    return `${critical.length} critical open case(s), ${pending.length} pending. Highest scores: ${top.map((r) => `${r.id.slice(0, 8)} (${r.priority_score}, ${r.status})`).join(", ") || "none"}.`;
  }
  if (/sector|area|where/i.test(lower)) {
    const bySector = {};
    for (const r of pending) bySector[r.area] = (bySector[r.area] || 0) + 1;
    return `Pending requests by area: ${Object.entries(bySector).map(([a, c]) => `${a}: ${c}`).join(", ") || "none"}. Total pending: ${pending.length}.`;
  }
  if (/food|donation|stock|supply/i.test(lower)) {
    return `Food stock: ${goodFood} usable boxes across ${donRows.length} donation batch(es). Donations with expired or near-expiry status are blocked by the expiry gate.`;
  }
  return `Grounded desk snapshot: ${reqRows.length} total requests (${pending.length} pending, ${critical.length} critical), ${resRows.filter((r) => Number(r.available) === 1).length} free resources, ${goodFood} usable food boxes. Ask about boats, urgent cases, sectors, or food stock.`;
}

// -------------------- Routes --------------------
export async function handleDualModeApi({ db, method, path, query, body, auth, optionalSession, requirePermission }) {
  const upper = String(method || "GET").toUpperCase();
  const nowIso = new Date().toISOString();
  const json = (status, payload) => ({ status, body: payload });
  const err = (status, message) => json(status, { ok: false, error: message });

  // Display name update
  if (path === "/api/profile/name") {
    if (upper !== "POST") return err(405, "Method not allowed");
    const check = await requirePermission("profile.update");
    if (check.error) return check.error;
    const user = await db.queryOne("SELECT * FROM users WHERE username=?", [check.session.username]);
    if (!user) return err(401, "Account not found.");
    try {
      const name = requireName(body.displayName ?? body.name);
      await db.execute("UPDATE users SET display_name=? WHERE username=?", [name, user.username]);
      await appendAudit(db, user.username, "PROFILE_NAME_UPDATED", `displayName=${name}`);
      return json(200, greetingFor({ ...user, display_name: name }));
    } catch (e) {
      return err(400, e.message || "Invalid name.");
    }
  }

  // Home advisor
  if (path === "/api/home/advise") {
    if (upper !== "POST") return err(405, "Method not allowed");
    const issue = String(body.issue ?? "").trim();
    if (issue.length < 3 || issue.length > 1000) return err(400, "Describe your problem in 3–1000 characters.");
    return json(200, await buildAdvice(db, issue, body.category, body.language));
  }

  // Listings
  if (path === "/api/listings") {
    if (upper === "GET") {
      let rows;
      if (query.get("all") === "true") {
        const check = await requirePermission("listings.approve");
        if (check.error) return check.error;
        rows = await db.queryAll("SELECT * FROM service_listings ORDER BY created_at DESC");
      } else if (query.get("mine") === "true") {
        const check = await requirePermission("listings.create");
        if (check.error) return check.error;
        rows = await db.queryAll("SELECT * FROM service_listings WHERE provider_username=? ORDER BY created_at DESC", [check.session.username]);
      } else {
        rows = await db.queryAll("SELECT * FROM service_listings WHERE status='APPROVED' ORDER BY pkr_min ASC");
      }
      if (query.get("category") && query.get("category") !== "ALL") {
        rows = rows.filter((r) => r.category === query.get("category"));
      }
      if (query.get("area")) {
        const area = String(query.get("area")).toLowerCase();
        rows = rows.filter((r) => String(r.area || "").toLowerCase().includes(area));
      }
      return json(200, { items: rows.map(listingRowToJson) });
    }
    if (upper === "POST") {
      const check = await requirePermission("listings.create");
      if (check.error) return check.error;
      const category = String(body.category ?? "").toUpperCase();
      const title = String(body.title ?? "").trim();
      const description = String(body.description ?? "").trim();
      const area = String(body.area ?? "").trim();
      const phone = String(body.phone ?? "").trim();
      const pkrMin = Number(body.pkrMin), pkrMax = Number(body.pkrMax);
      if (!CATEGORIES.has(category)) return err(400, "Select a valid service category.");
      if (title.length < 3 || title.length > 120 || description.length < 5 || description.length > 600) {
        return err(400, "Provide a title (3–120 chars) and description (5–600 chars).");
      }
      if (!area || area.length > 80 || !/^\+?[1-9][0-9\s()-]{6,18}$/.test(phone)) {
        return err(400, "Provide a service area and valid phone number.");
      }
      if (!Number.isInteger(pkrMin) || !Number.isInteger(pkrMax) || pkrMin < 0 || pkrMax < pkrMin || pkrMax > 10_000_000) {
        return err(400, "Enter valid PKR min/max ranges.");
      }
      const actor = await db.queryOne("SELECT * FROM users WHERE username=?", [check.session.username]);
      const isApprover = RoleAllowsApprove(actor.role);
      const status = isApprover ? "APPROVED" : "PENDING";
      const id = "LST-" + crypto.randomUUID().slice(0, 8).toUpperCase();
      try {
        await db.transaction(async (tx) => {
          const res = await tx.execute(
            "INSERT INTO service_listings(id,provider_username,provider_name,category,title,description,area,phone,pkr_min,pkr_max,status,created_at) " +
            "SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM service_listings WHERE id=?)",
            [id, actor.username, actor.display_name || actor.username, category, title, description, area, phone, pkrMin, pkrMax, status, nowIso, id]
          );
          if (res.changes !== 1) throw new Error("Listing id collision; retry.");
          await appendAudit(tx, actor.username, "LISTING_CREATED", `id=${id},status=${status}`);
        });
        const row = await db.queryOne("SELECT * FROM service_listings WHERE id=?", [id]);
        return json(201, { listing: listingRowToJson(row) });
      } catch (e) {
        return err(400, e.message || "Could not publish listing.");
      }
    }
    return err(405, "Method not allowed");
  }

  const listingAction = path.match(/^\/api\/listings\/([^/]+)\/(approve|suspend)$/);
  if (listingAction) {
    if (upper !== "POST") return err(405, "Method not allowed");
    const check = await requirePermission("listings.approve");
    if (check.error) return check.error;
    const [, id, action] = listingAction;
    const next = action === "approve" ? "APPROVED" : "SUSPENDED";
    try {
      const out = await db.transaction(async (tx) => {
        const res = await tx.execute("UPDATE service_listings SET status=? WHERE id=? AND status<>?", [next, id, next]);
        if (res.changes !== 1) throw new Error("Listing not found or already in that state.");
        await appendAudit(tx, check.session.username, "LISTING_STATUS_CHANGED", `id=${id},to=${next}`);
        return tx.queryOne("SELECT * FROM service_listings WHERE id=?", [id]);
      });
      return json(200, { listing: listingRowToJson(out) });
    } catch (e) {
      return err(409, e.message || "Could not update listing.");
    }
  }

  // Home service bookings
  if (path === "/api/home/requests") {
    if (upper === "GET") {
      let rows;
      if (query.get("provider") === "true" || (auth && (auth.role === "PROVIDER" || auth.role === "ADMIN" || auth.role === "COORDINATOR"))) {
        rows = await db.queryAll(
          "SELECT h.*, l.title AS listing_title, l.provider_username, l.provider_name FROM home_service_requests h " +
          "LEFT JOIN service_listings l ON l.id=h.listing_id " +
          "WHERE (?='ADMIN' OR ?='COORDINATOR' OR l.provider_username=?) ORDER BY h.created_at DESC",
          [auth?.role || "", auth?.role || "", auth?.username || ""]
        );
      } else if (auth) {
        rows = await db.queryAll(
          "SELECT h.*, l.title AS listing_title, l.provider_username, l.provider_name FROM home_service_requests h " +
          "LEFT JOIN service_listings l ON l.id=h.listing_id " +
          "WHERE h.customer_username=? OR h.customer_phone=? OR (h.customer_email<>'' AND LOWER(h.customer_email)=LOWER(?)) ORDER BY h.created_at DESC",
          [auth.username, auth.username, auth.username]
        );
      } else {
        // Guests can track their own bookings with the email they booked with.
        const email = String(query.get("email") || "").trim().toLowerCase();
        if (!email) return err(401, "Sign in, or provide the email you booked with, to view bookings.");
        rows = await db.queryAll(
          "SELECT h.*, l.title AS listing_title, l.provider_username, l.provider_name FROM home_service_requests h " +
          "LEFT JOIN service_listings l ON l.id=h.listing_id " +
          "WHERE h.customer_email<>'' AND LOWER(h.customer_email)=LOWER(?) ORDER BY h.created_at DESC",
          [email]
        );
      }
      return json(200, { items: rows.map(homeBookingRowToJson) });
    }
    if (upper === "POST") {
      // Guest or signed-in residents can book; idempotent on the client UUID.
      const id = String(body.id ?? body.idempotencyKey ?? "").trim();
      if (!UUID_RE.test(id)) return err(400, "A valid booking id (UUID) is required.");
      const listingId = String(body.listingId ?? "").trim();
      const issue = String(body.issue ?? "").trim();
      const customerName = String(body.customerName ?? "").trim();
      const customerPhone = String(body.customerPhone ?? "").trim();
      const customerEmail = String(body.customerEmail ?? "").trim().toLowerCase();
      const address = String(body.address ?? "").trim();
      const preferredTime = String(body.preferredTime ?? "").trim();
      if (!listingId || issue.length < 3 || customerName.length < 2 || address.length < 3) {
        return err(400, "Listing, issue, name and address are required.");
      }
      if (!/^\+?[1-9][0-9\s()-]{6,18}$/.test(customerPhone)) return err(400, "Enter a valid contact phone number.");
      if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(customerEmail)) return err(400, "Enter a valid email address.");
      if (preferredTime.length > 80) return err(400, "Preferred time is too long.");
      try {
        const out = await db.transaction(async (tx) => {
          const existing = await tx.queryOne("SELECT * FROM home_service_requests WHERE id=?", [id]);
          if (existing) return { created: false, row: existing };
          const listing = await tx.queryOne("SELECT * FROM service_listings WHERE id=? AND status='APPROVED'", [listingId]);
          if (!listing) throw Object.assign(new Error("Approved provider not found."), { status: 404 });
          const inserted = await tx.execute(
            "INSERT INTO home_service_requests(id,listing_id,customer_username,customer_name,customer_phone,customer_email,issue,address,preferred_time,estimated_pkr_min,estimated_pkr_max,status,created_at) " +
            "SELECT ?,?,?,?,?,?,?,?,?,?,?,'REQUESTED',? WHERE NOT EXISTS (" +
            "SELECT 1 FROM home_service_requests WHERE listing_id=? AND status IN ('REQUESTED','ACCEPTED'))",
            [id, listingId, auth?.username || "guest", customerName, customerPhone, customerEmail, issue, address, preferredTime,
              listing.pkr_min, listing.pkr_max, nowIso, listingId]
          );
          if (inserted.changes !== 1) {
            throw Object.assign(new Error("Provider is already booked for an active job."), { status: 409 });
          }
          await appendAudit(tx, auth?.username || "guest", "HOME_BOOKING_CREATED", `id=${id},listing=${listingId}`);
          return { created: true, row: await tx.queryOne("SELECT * FROM home_service_requests WHERE id=?", [id]) };
        });
        const joined = await db.queryOne(
          "SELECT h.*, l.title AS listing_title, l.provider_username, l.provider_name FROM home_service_requests h " +
          "LEFT JOIN service_listings l ON l.id=h.listing_id WHERE h.id=?", [id]
        );
        return json(out.created ? 201 : 200, { request: homeBookingRowToJson(joined || out.row), replayed: !out.created });
      } catch (e) {
        return err(e.status || 400, e.message || "Booking failed.");
      }
    }
    return err(405, "Method not allowed");
  }

  const bookingAction = path.match(/^\/api\/home\/requests\/([^/]+)\/(accept|complete|cancel)$/);
  if (bookingAction) {
    if (upper !== "POST") return err(405, "Method not allowed");
    const check = await optionalSession();
    if (!check) return err(401, "Sign-in required.");
    const [, id, action] = bookingAction;
    const transitions = {
      accept: { from: ["REQUESTED"], to: "ACCEPTED" },
      complete: { from: ["ACCEPTED"], to: "COMPLETED" },
      cancel: { from: ["REQUESTED", "ACCEPTED"], to: "CANCELLED" }
    };
    const tr = transitions[action];
    try {
      const row = await db.transaction(async (tx) => {
        const current = await tx.queryOne(
          "SELECT h.*, l.provider_username FROM home_service_requests h LEFT JOIN service_listings l ON l.id=h.listing_id WHERE h.id=?", [id]
        );
        if (!current) throw Object.assign(new Error("Booking not found."), { status: 404 });
        const isOwner = current.provider_username === check.username;
        const isManager = ["ADMIN", "COORDINATOR"].includes(check.role);
        const isCustomer = current.customer_username === check.username;
        if (!(isManager || (action === "cancel" && isCustomer) || (action !== "cancel" && isOwner))) {
          throw Object.assign(new Error("You cannot perform this action on this booking."), { status: 403 });
        }
        if (!tr.from.includes(current.status)) {
          throw Object.assign(new Error(`Cannot ${action} a ${current.status} booking.`), { status: 409 });
        }
        const res = await tx.execute(
          `UPDATE home_service_requests SET status=? WHERE id=? AND status=?`, [tr.to, id, current.status]
        );
        if (res.changes !== 1) throw Object.assign(new Error("Booking changed concurrently."), { status: 409 });
        await appendAudit(tx, check.username, "HOME_BOOKING_STATUS", `id=${id},from=${current.status},to=${tr.to}`);
        return tx.queryOne(
          "SELECT h.*, l.title AS listing_title, l.provider_username, l.provider_name FROM home_service_requests h " +
          "LEFT JOIN service_listings l ON l.id=h.listing_id WHERE h.id=?", [id]
        );
      });
      return json(200, { request: homeBookingRowToJson(row) });
    } catch (e) {
      return err(e.status || 400, e.message || "Could not update booking.");
    }
  }

  // Rahat AI companion / coordinator copilot
  if (path === "/api/ai/chat") {
    if (upper !== "POST") return err(405, "Method not allowed");
    const mode = String(body.mode ?? "resident_intake");
    const message = String(body.message ?? "").trim();
    if (!message || message.length > 2000) return err(400, "Enter a message (1–2000 characters).");
    const language = resolveLanguage(body.language, message);
    if (mode === "coordinator_copilot") {
      const check = await requirePermission("requests.assign");
      if (check.error) return check.error;
      const reply = await copilotAnswer(db, message);
      return json(200, {
        reply, language: "en", engineUsed: "offline-fallback",
        dataReferences: ["requests", "resources", "donations"],
        safetyLevel: null, solutionPlan: null, suggestedServices: []
      });
    }
    const lang = language === "ur" ? "ur" : language === "roman_urdu" ? "roman_urdu" : "en";
    const hasExistingSlots = body.currentSlots && Object.keys(body.currentSlots).some((k) => body.currentSlots[k]);
    const hasFloodContext = /sector|سیکٹر|flood|sailab|سیلاب|rescue|trapped|phans|پھنس|boat|kashti|کشتی|ration|rashan|راشن|shelter|khaima|خیمہ|people|afraad|afrad|افراد|لوگ|bimar|بیمار/i.test(message);
    const isHomeRepair = /tap|faucet|pipe|sink|drain|toilet|commode|flush|socket|switch|breaker|fuse|wiring|spark|changari|gas leak|gas ki bo|geyser|heater|fridge|ac|washing machine|wall crack|plaster|nal|nalka|tonti|tipta|tapak|bijli|pankha|deewar|darar|diy|pkr|repair|نل|ٹونٹی|پائپ|نالا|ساکٹ|سوئچ|بجلی|چنگاری|گیس|گیزر|فریج|دیوار|درار|ٹوائلٹ|ٹپک|مرمت/i.test(message);
    if (!hasExistingSlots && !hasFloodContext && isHomeRepair) {
      const advice = await buildAdvice(db, message, "AUTO", body.language);
      const dangerous = !advice.diyAllowed;
      const summary = dangerous
        ? `⚠ CALL_PROFESSIONAL — ${advice.title}\n${advice.warning}`
        : `✓ DIY_SAFE — ${advice.title}\n${advice.diagnosis}\n${advice.steps.slice(0, 3).map((s, i) => `${i + 1}. ${s.text}`).join("\n")}\nEstimated PKR ${advice.estimate.totalMin}–${advice.estimate.totalMax} (open Home Help & Brands to view full parts & book a verified provider).`;
      return json(200, {
        reply: summary,
        language: lang === "roman_urdu" ? "roman-ur" : lang,
        engineUsed: "offline-fallback",
        extractedSlots: {},
        missingSlots: [],
        readyToSubmit: false,
        suggestedAction: "open_homehelp",
        dataReferences: advice,
        safetyLevel: advice.safetyLevel,
        solutionPlan: solutionPlanFromAdvice(advice, advice.safetyLevel),
        suggestedServices: (advice.listings || []).slice(0, 4)
      });
    }
    const slots = extractIntakeSlots(message, body.currentSlots || {});
    const missing = missingSlots(slots);
    const readyToSubmit = missing.length === 0;
    const replies = {
      en: readyToSubmit
        ? `I have everything needed: ${slots.householdSize} people in ${slots.sector} near ${slots.landmark}, needing ${slots.needType}. Review the details and press "Confirm & Send Request".`
        : `I can help you send a relief request. Still needed: ${missing.join(", ")}. Tell me your sector, a nearby landmark, how many people, and what you need (food, water, medical or rescue).`,
      ur: readyToSubmit
        ? `تمام معلومات مل گئیں: ${slots.sector}، ${slots.landmark}، ${slots.householdSize} افراد، ضرورت ${slots.needType}۔ نیچے دیے گئے بٹن سے درخواست کی تصدیق کریں۔`
        : `میں امدادی درخواست بھیجنے میں مدد کر سکتا ہوں۔ ابھی ضرورت ہے: ${missing.join(", ")}۔ اپنا سیکٹر، نشان، افراد کی تعداد اور ضرورت بتائیں۔`,
      roman_urdu: readyToSubmit
        ? `Sab details mil gayi: ${slots.sector}, ${slots.landmark}, ${slots.householdSize} log, zaroorat ${slots.needType}. Neeche "Confirm & Send Request" dabayein.`
        : `Main aapki relief request bhejne mein madad kar sakta hoon. Abhi chahiye: ${missing.join(", ")}. Sector, landmark, kitne log aur kya chahiye batayein.`
    };
    const approved = (await db.queryAll("SELECT * FROM service_listings WHERE status='APPROVED' ORDER BY pkr_min ASC"))
      .map(listingRowToJson).slice(0, 4);
    const rescuePlan = {
      title: lang === "ur" ? "سیلاب / ایمرجنسی ریسکیو" : "Flood / Emergency rescue",
      category: "RESCUE",
      safetyLevel: "CALL_PROFESSIONAL",
      diyAllowed: false,
      whatToDoNow: lang === "ur"
        ? "فوراً محفوظ اونچی جگہ منتقل ہوں، بجلی/گیس بند کریں اور ریسکیو ٹیم کو کال کریں۔"
        : lang === "roman_urdu"
        ? "Foran safe oonchi jagah chale jayein, bijli/gas band karein aur rescue team ko call karein."
        : "Move to a safe higher floor now, switch off electricity/gas if reachable, and call the rescue team.",
      howToSolve: [
        "Share your sector, nearby landmark, household size and need so we can send a grounded rescue request.",
        "Confirm & Send Request to dispatch the ticket to the response desk."
      ],
      toolsAndParts: ["Emergency go-bag", "Drinking water", "Medicines / first aid", "Phone & power bank"],
      estimatedPkrRange: null,
      missingSlots: missing
    };
    return json(200, {
      reply: replies[lang], language: lang, engineUsed: "offline-fallback",
      extractedSlots: slots, missingSlots: missing, readyToSubmit,
      suggestedAction: readyToSubmit ? "CONFIRM_RESCUE_REQUEST" : "COLLECT_SLOTS",
      dataReferences: [],
      safetyLevel: "CALL_PROFESSIONAL",
      solutionPlan: rescuePlan,
      suggestedServices: approved
    });
  }

  return null;
}

function RoleAllowsApprove(role) {
  return role === "ADMIN" || role === "SUPER_ADMIN" || role === "AGENCY_ADMIN" || role === "COORDINATOR";
}
