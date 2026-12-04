/**
 * Languages FixNexus offers. Gemini Live native-audio models detect and switch spoken language
 * on their own; we steer them through the system instruction rather than forcing a language code.
 * "Auto" (default) means: reply in whatever language the customer is speaking right now.
 */
export interface SupportedLanguage {
  code: string; // preference key stored in DB
  bcp47: string; // BCP-47 tag (used for browser speech fallback + UI)
  label: string; // English label
  nativeLabel: string; // Native script label
  region: 'AUTO' | 'INDIA' | 'GLOBAL';
  script: string; // dominant script, used for local script-based detection
  promptHint: string; // how Gemini should speak it
}

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  { code: 'Auto', bcp47: 'und', label: 'Auto-detect', nativeLabel: 'Auto', region: 'AUTO', script: 'Any', promptHint: 'Detect the language the customer is speaking in each turn and reply in that same language and style (including code-mixed Hinglish/Tanglish).' },
  { code: 'Hinglish', bcp47: 'hi-IN', label: 'Hinglish (Hindi + English)', nativeLabel: 'हिंग्लिश', region: 'INDIA', script: 'Latin', promptHint: 'Natural conversational Hinglish: Romanised Hindi mixed with English technical words (filter, reset, warranty, slot).' },
  { code: 'English', bcp47: 'en-IN', label: 'English (India)', nativeLabel: 'English', region: 'INDIA', script: 'Latin', promptHint: 'Clear, concise Indian English.' },
  { code: 'Hindi', bcp47: 'hi-IN', label: 'Hindi', nativeLabel: 'हिन्दी', region: 'INDIA', script: 'Devanagari', promptHint: 'Simple conversational Hindi; keep model numbers and clause IDs exact.' },
  { code: 'Marathi', bcp47: 'mr-IN', label: 'Marathi', nativeLabel: 'मराठी', region: 'INDIA', script: 'Devanagari', promptHint: 'Natural conversational Marathi.' },
  { code: 'Bengali', bcp47: 'bn-IN', label: 'Bengali', nativeLabel: 'বাংলা', region: 'INDIA', script: 'Bengali', promptHint: 'Natural conversational Bengali.' },
  { code: 'Assamese', bcp47: 'as-IN', label: 'Assamese', nativeLabel: 'অসমীয়া', region: 'INDIA', script: 'Bengali', promptHint: 'Simple conversational Assamese.' },
  { code: 'Tamil', bcp47: 'ta-IN', label: 'Tamil', nativeLabel: 'தமிழ்', region: 'INDIA', script: 'Tamil', promptHint: 'Natural conversational Tamil (Tanglish is fine for technical terms).' },
  { code: 'Telugu', bcp47: 'te-IN', label: 'Telugu', nativeLabel: 'తెలుగు', region: 'INDIA', script: 'Telugu', promptHint: 'Natural conversational Telugu.' },
  { code: 'Kannada', bcp47: 'kn-IN', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', region: 'INDIA', script: 'Kannada', promptHint: 'Natural conversational Kannada.' },
  { code: 'Malayalam', bcp47: 'ml-IN', label: 'Malayalam', nativeLabel: 'മലയാളം', region: 'INDIA', script: 'Malayalam', promptHint: 'Natural conversational Malayalam.' },
  { code: 'Gujarati', bcp47: 'gu-IN', label: 'Gujarati', nativeLabel: 'ગુજરાતી', region: 'INDIA', script: 'Gujarati', promptHint: 'Natural conversational Gujarati.' },
  { code: 'Punjabi', bcp47: 'pa-IN', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', region: 'INDIA', script: 'Gurmukhi', promptHint: 'Natural conversational Punjabi.' },
  { code: 'Odia', bcp47: 'or-IN', label: 'Odia', nativeLabel: 'ଓଡ଼ିଆ', region: 'INDIA', script: 'Odia', promptHint: 'Simple conversational Odia.' },
  { code: 'Urdu', bcp47: 'ur-IN', label: 'Urdu', nativeLabel: 'اردو', region: 'INDIA', script: 'Arabic', promptHint: 'Polite conversational Urdu.' },
  { code: 'Arabic', bcp47: 'ar-EG', label: 'Arabic', nativeLabel: 'العربية', region: 'GLOBAL', script: 'Arabic', promptHint: 'Modern Standard Arabic, simple sentences.' },
  { code: 'Spanish', bcp47: 'es-ES', label: 'Spanish', nativeLabel: 'Español', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational Spanish.' },
  { code: 'French', bcp47: 'fr-FR', label: 'French', nativeLabel: 'Français', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational French.' },
  { code: 'German', bcp47: 'de-DE', label: 'German', nativeLabel: 'Deutsch', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational German.' },
  { code: 'Portuguese', bcp47: 'pt-BR', label: 'Portuguese', nativeLabel: 'Português', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational Portuguese.' },
  { code: 'Italian', bcp47: 'it-IT', label: 'Italian', nativeLabel: 'Italiano', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational Italian.' },
  { code: 'Dutch', bcp47: 'nl-NL', label: 'Dutch', nativeLabel: 'Nederlands', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational Dutch.' },
  { code: 'Polish', bcp47: 'pl-PL', label: 'Polish', nativeLabel: 'Polski', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational Polish.' },
  { code: 'Russian', bcp47: 'ru-RU', label: 'Russian', nativeLabel: 'Русский', region: 'GLOBAL', script: 'Cyrillic', promptHint: 'Conversational Russian.' },
  { code: 'Turkish', bcp47: 'tr-TR', label: 'Turkish', nativeLabel: 'Türkçe', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational Turkish.' },
  { code: 'Indonesian', bcp47: 'id-ID', label: 'Indonesian', nativeLabel: 'Bahasa Indonesia', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational Indonesian.' },
  { code: 'Vietnamese', bcp47: 'vi-VN', label: 'Vietnamese', nativeLabel: 'Tiếng Việt', region: 'GLOBAL', script: 'Latin', promptHint: 'Conversational Vietnamese.' },
  { code: 'Thai', bcp47: 'th-TH', label: 'Thai', nativeLabel: 'ไทย', region: 'GLOBAL', script: 'Thai', promptHint: 'Polite conversational Thai.' },
  { code: 'Japanese', bcp47: 'ja-JP', label: 'Japanese', nativeLabel: '日本語', region: 'GLOBAL', script: 'Japanese', promptHint: 'Polite conversational Japanese.' },
  { code: 'Korean', bcp47: 'ko-KR', label: 'Korean', nativeLabel: '한국어', region: 'GLOBAL', script: 'Hangul', promptHint: 'Polite conversational Korean.' },
  { code: 'Chinese', bcp47: 'cmn-CN', label: 'Chinese (Mandarin)', nativeLabel: '中文', region: 'GLOBAL', script: 'Han', promptHint: 'Conversational Mandarin Chinese.' },
];

export function getLanguageConfig(nameOrCode?: string | null): SupportedLanguage {
  if (!nameOrCode) return SUPPORTED_LANGUAGES[0];
  const lower = nameOrCode.toLowerCase().trim();
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === lower || l.bcp47.toLowerCase() === lower) ||
    SUPPORTED_LANGUAGES.find((l) => l.label.toLowerCase().includes(lower) || l.nativeLabel.toLowerCase() === lower) ||
    SUPPORTED_LANGUAGES[0]
  );
}

/** Languages a technician brief can be translated into (the Indian set). */
export const TECH_LANGUAGES = SUPPORTED_LANGUAGES.filter((l) => l.region === 'INDIA').map((l) => l.code);

const SCRIPT_RANGES: Array<[RegExp, string]> = [
  [/[஀-௿]/, 'Tamil'],
  [/[ఀ-౿]/, 'Telugu'],
  [/[ಀ-೿]/, 'Kannada'],
  [/[ഀ-ൿ]/, 'Malayalam'],
  [/[઀-૿]/, 'Gujarati'],
  [/[਀-੿]/, 'Punjabi'],
  [/[଀-୿]/, 'Odia'],
  [/[ঀ-৿]/, 'Bengali'],
  [/[؀-ۿ]/, 'Urdu'],
  [/[฀-๿]/, 'Thai'],
  [/[぀-ヿ]/, 'Japanese'],
  [/[가-힯]/, 'Korean'],
  [/[一-鿿]/, 'Chinese'],
  [/[Ѐ-ӿ]/, 'Russian'],
];

const HINGLISH_MARKERS = /\b(nahi|nahin|kar|raha|rahi|hai|hain|mera|meri|kya|kaise|kyun|thanda|garam|paani|chal|band|theek|bhai|ji|haan|accha|abhi|kab|kitna|wala|wali|ho|gaya|gayi)\b/i;
const MARATHI_MARKERS = /(आहे|नाही|माझा|माझे|करत|होत|काय|कसं|झाले)/;

/**
 * Cheap, offline language guess used for captions, analytics and the typed-chat fallback.
 * Gemini does the real detection during voice sessions; this keeps the UI honest when it is offline.
 */
export function detectLanguageFromText(text: string): string {
  const t = (text || '').trim();
  if (!t) return 'Auto';
  for (const [rx, lang] of SCRIPT_RANGES) if (rx.test(t)) return lang;
  if (/[ऀ-ॿ]/.test(t)) return MARATHI_MARKERS.test(t) ? 'Marathi' : 'Hindi';
  if (HINGLISH_MARKERS.test(t)) return 'Hinglish';
  if (/[¿¡ñ]|\b(el|la|los|las|no funciona|por favor|gracias)\b/i.test(t)) return 'Spanish';
  if (/\b(le|la|les|ne marche pas|s'il vous plaît|merci|bonjour)\b/i.test(t) && /[éèàç]/.test(t)) return 'French';
  if (/\b(funktioniert|nicht|bitte|danke|ich)\b/i.test(t)) return 'German';
  return 'English';
}
