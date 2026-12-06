import type { DatabaseSync } from 'node:sqlite';

/**
 * Brand / appliance-type recognition from free text (voice transcripts, typed chat, form fields).
 * Used by triage, RAG and ticket creation so a "Daikin AC" question never cites another brand's manual.
 */

export function cleanField(val?: string | null): string {
  const s = (val ?? '').toString().trim();
  return /^(unknown|unlisted|n\/a|na|none|null|nil|undefined|-|not sure)$/i.test(s) ? '' : s;
}

const BRAND_ALIASES: Array<[RegExp, string]> = [
  [/\b(iphone|ipad|macbook|imac|airpods|apple watch)\b/i, 'Apple'],
  [/\b(redmi|poco|\bmi\b)\b/i, 'Xiaomi'],
  [/\b(galaxy)\b/i, 'Samsung'],
  [/\b(playstation|ps5|ps4|bravia)\b/i, 'Sony'],
  [/\b(xbox|surface)\b/i, 'Microsoft'],
  [/\b(pixel|nest)\b/i, 'Google'],
  [/\b(ao smith|a\.o\.? smith)\b/i, 'A.O. Smith'],
  [/\b(tp link|tplink)\b/i, 'TP-Link'],
  [/\b(fire boltt|fireboltt)\b/i, 'Fire-Boltt'],
  [/\b(o general|ogeneral)\b/i, 'O General'],
  [/\b(bluestar|blue star)\b/i, 'Blue Star'],
  [/\b(d link|dlink)\b/i, 'D-Link'],
  [/\b(v guard|vguard)\b/i, 'V-Guard'],
  [/\b(cp plus|cpplus)\b/i, 'CP Plus'],
];

/** Top brands as commonly written in Indian scripts. */
const NATIVE_BRANDS: Array<[string[], string]> = [
  [['सैमसंग', 'சாம்சங்', 'సామ్‌సంగ్', 'సాంసంగ్', 'ಸ್ಯಾಮ್‌ಸಂಗ್', 'സാംസങ്', 'স্যামসাং', 'સેમસંગ', 'ਸੈਮਸੰਗ', 'سام سنگ'], 'Samsung'],
  [['एलजी', 'எல்ஜி', 'ఎల్జీ', 'ಎಲ್‌ಜಿ', 'എൽജി', 'এলজি', 'એલજી', 'ਐਲਜੀ', 'ایل جی'], 'LG'],
  [['डाइकिन', 'डायकिन', 'டெய்கின்', 'டைகின்', 'డైకిన్', 'ಡೈಕಿನ್', 'ഡൈക്കിൻ', 'ডাইকিন', 'ડાઇકિન'], 'Daikin'],
  [['वोल्टास', 'வோல்டாஸ்', 'వోల్టాస్', 'ವೋಲ್ಟಾಸ್', 'വോൾട്ടാസ്', 'ভোল্টাস', 'વોલ્ટાસ'], 'Voltas'],
  [['व्हर्लपूल', 'वर्लपूल', 'வேர்ல்பூல்', 'వర్ల్‌పూల్', 'ವರ್ಲ್‌ಪೂಲ್', 'വേൾപൂൾ', 'হুইর্লপুল', 'વ્હર્લપૂલ'], 'Whirlpool'],
  [['सोनी', 'சோனி', 'సోనీ', 'ಸೋನಿ', 'സോണി', 'সনি', 'સોની', 'ਸੋਨੀ', 'سونی'], 'Sony'],
  [['हैवेल्स', 'ஹேவல்ஸ்', 'హావెల్స్', 'ಹ್ಯಾವೆಲ್ಸ್', 'ഹാവെൽസ്', 'হ্যাভেলস', 'હેવેલ્સ'], 'Havells'],
  [['बजाज', 'பஜாஜ்', 'బజాజ్', 'ಬಜಾಜ್', 'ബജാജ്', 'বাজাজ', 'બજાજ', 'ਬਜਾਜ'], 'Bajaj'],
  [['गोदरेज', 'கோத்ரேஜ்', 'గోద్రేజ్', 'ಗೋದ್ರೇಜ್', 'ഗോദ്റെജ്', 'গোদরেজ', 'ગોદરેજ'], 'Godrej'],
];

const TYPE_KEYWORDS: Array<[RegExp, string]> = [
  [/\b(gaming console|playstation|ps5|ps4|xbox|nintendo|console)\b/i, 'Gaming Console'],
  [/\b(projector|beamer)\b/i, 'Projector'],
  [/\b(smart lock|door lock|digital lock|fingerprint lock)\b/i, 'Smart Door Lock'],
  [/\b(hair dryer|trimmer|shaver|straightener)\b/i, 'Hair Dryer & Trimmer'],
  [/\b(water dispenser|dispenser)\b/i, 'Water Dispenser'],
  [/\b(tv remote|remote control|smart tv|television|\btv\b|hdmi|backlight|bravia)\b/i, 'Television'],
  [/\b(window ac)\b/i, 'Window AC'],
  [/\b(split ac|air conditioner|\bac\b|a\.c\.|compressor|thanda|cooling nahi|inverter ac)\b/i, 'Air Conditioner (Split)'],
  [/\b(washing machine|washer|front load|top load|spin|drum|kapde)\b/i, 'Washing Machine (Top & Front Load)'],
  [/\b(refrigerator|fridge|freezer|deep freezer)\b/i, 'Refrigerator (Single & Double Door)'],
  [/\b(wi-?fi|router|modem|wan light|internet box|mesh)\b/i, 'Wi-Fi Router'],
  [/\b(printer|spooler|cartridge|printhead|paper jam|ink tank)\b/i, 'Printer'],
  [/\b(geyser|water heater|garam paani)\b/i, 'Geyser'],
  [/\b(microwave|oven|magnetron)\b/i, 'Microwave Oven'],
  [/\b(air fryer|airfryer)\b/i, 'Air Fryer'],
  [/\b(mixer|grinder|juicer)\b/i, 'Mixer Grinder'],
  [/\b(induction|cooktop)\b/i, 'Induction Cooktop'],
  [/\b(dishwasher)\b/i, 'Dishwasher'],
  [/\b(water purifier|ro purifier|\bro\b|tds|purifier water)\b/i, 'Water Purifier (RO)'],
  [/\b(ceiling fan|bldc fan|pankha)\b/i, 'Ceiling Fan'],
  [/\b(pedestal fan|table fan)\b/i, 'Table / Pedestal Fan'],
  [/\b(air cooler|cooler|kooler)\b/i, 'Air Cooler'],
  [/\b(room heater|heater|blower)\b/i, 'Room Heater'],
  [/\b(smart bulb|led light|bulb)\b/i, 'LED Light / Smart Bulb'],
  [/\b(smart speaker|alexa|echo|google home)\b/i, 'Smart Speaker'],
  [/\b(soundbar|sound bar|home theatre)\b/i, 'Soundbar'],
  [/\b(bluetooth speaker|portable speaker)\b/i, 'Bluetooth Speaker'],
  [/\b(earbud|earbuds|tws|airpods|airdopes|earphone)\b/i, 'TWS Earbuds'],
  [/\b(smartwatch|smart watch|watch)\b/i, 'Smartwatch'],
  [/\b(fitness band|band)\b/i, 'Fitness Band'],
  [/\b(mobile|phone|smartphone|iphone|redmi|galaxy)\b/i, 'Mobile Phone'],
  [/\b(tablet|ipad)\b/i, 'Tablet'],
  [/\b(laptop|notebook|macbook)\b/i, 'Laptop'],
  [/\b(desktop|\bpc\b|cpu cabinet)\b/i, 'Desktop'],
  [/\b(monitor|4k display|ips display)\b/i, 'Monitor'],
  [/\b(mouse|trackball|gaming mouse|wireless mouse)\b/i, 'Mouse'],
  [/\b(keyboard|mechanical keyboard|keypad)\b/i, 'Keyboard'],
  [/\b(webcam|web cam)\b/i, 'Webcam'],
  [/\b(smart ring|fitness ring|ultrahuman)\b/i, 'Smart Ring'],
  [/\b(vr headset|quest|virtual reality)\b/i, 'VR Headset'],
  [/\b(espresso|coffee machine|coffee maker)\b/i, 'Espresso Machine'],
  [/\b(humidifier)\b/i, 'Smart Humidifier'],
  [/\b(power bank|powerbank)\b/i, 'Power Bank'],
  [/\b(inverter battery|inverter)\b/i, 'Inverter'],
  [/\b(ups)\b/i, 'UPS'],
  [/\b(robot vacuum|robot cleaner)\b/i, 'Robot Vacuum'],
  [/\b(vacuum)\b/i, 'Vacuum Cleaner'],
  [/\b(steam iron|iron|press)\b/i, 'Iron'],
  [/\b(kettle)\b/i, 'Electric Kettle'],
  [/\b(toaster)\b/i, 'Toaster'],
  [/\b(chimney|kitchen hood)\b/i, 'Chimney'],
  [/\b(air purifier|aqi)\b/i, 'Air Purifier'],
  [/\b(cctv|security camera|ip camera)\b/i, 'CCTV Camera'],
];

let brandCache: { names: string[]; at: number } | null = null;

function brandNames(db: DatabaseSync): string[] {
  if (brandCache && Date.now() - brandCache.at < 60000) return brandCache.names;
  const names = (db.prepare('SELECT name FROM brands').all() as Array<{ name: string }>).map((b) => b.name);
  // Longest first so "Blue Star" beats "Star", "Mitsubishi Electric" beats nothing shorter, etc.
  names.sort((a, b) => b.length - a.length);
  brandCache = { names, at: Date.now() };
  return names;
}

const escapeRx = (s: string) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');

/** Brand names that are also everyday words: only accepted when capitalised and next to a product word. */
const AMBIGUOUS_BRANDS = new Set(['Nothing', 'Noise', 'Google', 'Nova', 'Venus', 'Titan', 'Lava', 'Honor', 'Glen', 'Vega', 'Atlantis', 'Symphony', 'Prestige', 'Butterfly', 'Pigeon', 'Boult', 'Marshall', 'Brother', 'Yale', 'Kent', 'Usha', 'Orient', 'Sharp', 'Carrier', 'Midea', 'Luminous']);

export function detectBrand(db: DatabaseSync, text: string): string {
  const t = ` ${text || ''} `;
  const shortField = (text || '').trim().split(/\s+/).length <= 3;
  for (const name of brandNames(db)) {
    if (AMBIGUOUS_BRANDS.has(name)) {
      if (new RegExp(`\\b${escapeRx(name)}\\b`).test(t) && (shortField || detectApplianceType(t))) return name;
      continue;
    }
    if (name.length <= 2) {
      if (new RegExp(`(^|[^A-Za-z])${escapeRx(name)}([^A-Za-z]|$)`).test(t)) return name; // e.g. LG, HP (case-sensitive)
      continue;
    }
    if (new RegExp(`\\b${escapeRx(name)}\\b`, 'i').test(t)) return name;
  }
  for (const [rx, brand] of BRAND_ALIASES) if (rx.test(t)) return brand;
  for (const [words, brand] of NATIVE_BRANDS) if (words.some((w) => t.includes(w))) return brand;
  return '';
}

/** Common device words in Indian scripts (spoken loan-words as people actually write them). */
const NATIVE_TYPE_WORDS: Array<[string[], string]> = [
  [['फ्रिज', 'फ़्रिज', 'रेफ्रिजरेटर', 'ஃப்ரிட்ஜ்', 'பிரிட்ஜ்', 'குளிர்சாதன', 'ఫ్రిజ్', 'ಫ್ರಿಜ್', 'ഫ്രിഡ്ജ്', 'ফ্রিজ', 'ફ્રિજ', 'ਫਰਿੱਜ', 'فریج', 'فرج'], 'Refrigerator (Single & Double Door)'],
  [['एसी', 'ए.सी', 'ஏசி', 'ஏ.சி', 'ఏసీ', 'ಎಸಿ', 'എസി', 'এসি', 'એસી', 'ਏਸੀ', 'اے سی'], 'Air Conditioner (Split)'],
  [['वॉशिंग मशीन', 'वाशिंग मशीन', 'वॉशिंग मशिन', 'வாஷிங் மெஷின்', 'వాషింగ్ మెషిన్', 'ವಾಷಿಂಗ್ ಮೆಷಿನ್', 'വാഷിംഗ് മെഷീൻ', 'ওয়াশিং মেশিন', 'વોશિંગ મશીન', 'ਵਾਸ਼ਿੰਗ ਮਸ਼ੀਨ', 'واشنگ مشین'], 'Washing Machine (Top & Front Load)'],
  [['टीवी', 'टीव्ही', 'टेलीविजन', 'டிவி', 'தொலைக்காட்சி', 'టీవీ', 'ಟಿವಿ', 'ടിവി', 'টিভি', 'ટીવી', 'ਟੀਵੀ', 'ٹی وی'], 'Television'],
  [['गीजर', 'गीझर', 'गिझर', 'கீசர்', 'గీజర్', 'ಗೀಸರ್', 'ഗീസർ', 'গিজার', 'ગીઝર', 'ਗੀਜ਼ਰ', 'گیزر'], 'Geyser'],
  [['माइक्रोवेव', 'மைக்ரோவேவ்', 'మైక్రోవేవ్', 'ಮೈಕ್ರೋವೇವ್', 'മൈക്രോവേവ്', 'মাইক্রোওয়েভ', 'માઇક્રોવેવ', 'ਮਾਈਕ੍ਰੋਵੇਵ', 'مائیکرو ویو'], 'Microwave Oven'],
  [['पंखा', 'पंखे', 'மின்விசிறி', 'ఫ్యాన్', 'ಫ್ಯಾನ್', 'ഫാൻ', 'পাখা', 'પંખો', 'ਪੱਖਾ', 'پنکھا'], 'Ceiling Fan'],
  [['प्रिंटर', 'பிரிண்டர்', 'ప్రింటర్', 'ಪ್ರಿಂಟರ್', 'പ്രിന്റർ', 'প্রিন্টার', 'પ્રિન્ટર', 'ਪ੍ਰਿੰਟਰ', 'پرنٹر'], 'Printer'],
  [['वाईफाई', 'वाई-फाई', 'राउटर', 'வைஃபை', 'ரவுட்டர்', 'వైఫై', 'ವೈಫೈ', 'വൈഫൈ', 'ওয়াইফাই', 'વાઇફાઇ', 'ਵਾਈਫਾਈ', 'وائی فائی'], 'Wi-Fi Router'],
  [['लैपटॉप', 'லேப்டாப்', 'ల్యాప్‌టాప్', 'ಲ್ಯಾಪ್‌ಟಾಪ್', 'ലാപ്ടോപ്പ്', 'ল্যাপটপ', 'લેપટોપ', 'ਲੈਪਟਾਪ', 'لیپ ٹاپ'], 'Laptop'],
  [['मोबाइल', 'मोबाईल', 'फोन', 'மொபைல்', 'போன்', 'ఫోన్', 'మొబైల్', 'ಮೊಬೈಲ್', 'മൊബൈൽ', 'মোবাইল', 'ফোন', 'મોબાઇલ', 'ਮੋਬਾਈਲ', 'موبائل', 'فون'], 'Mobile Phone'],
  [['प्यूरीफायर', 'आरओ', 'பியூரிஃபையர்', 'ప్యూరిఫైయర్', 'ಪ್ಯೂರಿಫೈಯರ್', 'പ്യൂരിഫയർ', 'পিউরিফায়ার', 'પ્યુરિફાયર'], 'Water Purifier (RO)'],
  [['मिक्सर', 'மிக்ஸி', 'மிக்சர்', 'మిక్సీ', 'ಮಿಕ್ಸಿ', 'മിക്സി', 'মিক্সার', 'મિક્સર'], 'Mixer Grinder'],
  [['कूलर', 'கூலர்', 'కూలర్', 'ಕೂಲರ್', 'കൂളർ', 'কুলার', 'કૂલર', 'ਕੂਲਰ', 'کولر'], 'Air Cooler'],
  [['इयरबड्स', 'ईयरबड्स', 'இயர்பட்ஸ்', 'ఇయర్‌బడ్స్', 'ಇಯರ್‌ಬಡ್ಸ್'], 'TWS Earbuds'],
];

export function detectApplianceType(text: string): string {
  for (const [rx, name] of TYPE_KEYWORDS) if (rx.test(text || '')) return name;
  const t = text || '';
  for (const [words, name] of NATIVE_TYPE_WORDS) if (words.some((w) => t.includes(w))) return name;
  return '';
}

/** Resolve brand + type from explicit values first, then from free text. */
export function inferApplianceContext(db: DatabaseSync, text: string, currentBrand?: string | null, currentType?: string | null): { brand: string; applianceType: string } {
  let brand = cleanField(currentBrand);
  let applianceType = cleanField(currentType);
  if (brand) {
    const exact = db.prepare('SELECT name FROM brands WHERE LOWER(name) = LOWER(?)').get(brand) as { name: string } | undefined;
    brand = exact?.name || detectBrand(db, brand) || brand;
  }
  if (applianceType) {
    const exact = db.prepare('SELECT name FROM appliance_types WHERE LOWER(name) = LOWER(?)').get(applianceType) as { name: string } | undefined;
    applianceType = exact?.name || detectApplianceType(applianceType) || applianceType;
  }
  const combined = `${text || ''} ${brand} ${applianceType}`;
  if (!brand) brand = detectBrand(db, combined);
  if (!applianceType) applianceType = detectApplianceType(combined);
  return { brand, applianceType };
}

export function isUnknownBrand(db: DatabaseSync, brand: string): boolean {
  if (!brand) return true;
  const row = db.prepare('SELECT is_catalogued FROM brands WHERE LOWER(name) = LOWER(?)').get(brand) as { is_catalogued: number } | undefined;
  return !row || row.is_catalogued === 0;
}

export function brandMultiplier(db: DatabaseSync, brand: string): number {
  const row = db.prepare('SELECT price_multiplier FROM brands WHERE LOWER(name) = LOWER(?)').get(brand) as { price_multiplier: number } | undefined;
  return row?.price_multiplier ?? 1;
}

export function typeRow(db: DatabaseSync, type: string) {
  return db.prepare('SELECT * FROM appliance_types WHERE LOWER(name) = LOWER(?)').get(type) as
    | { type_id: string; name: string; category: string; icon: string; expected_lifespan_years: number; avg_repair_mins: number; service_interval_months: number; app_name: string }
    | undefined;
}
