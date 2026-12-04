import type { DatabaseSync } from 'node:sqlite';
import { Type } from '@google/genai';
import { generateJson } from './gemini.ts';
import { broadcastEvent } from './sseHub.ts';

/** Field labels per technician language, used for the instant (offline) brief. Gemini refines it afterwards. */
const LABELS: Record<string, [string, string, string, string]> = {
  Hindi: ['उपकरण', 'समस्या', 'साथ लाएं', 'ग्राहक भाषा'],
  Hinglish: ['Device', 'Problem', 'Saath laayein', 'Customer bhasha'],
  English: ['Device', 'Problem', 'Carry', 'Customer language'],
  Marathi: ['उपकरण', 'तक्रार', 'सोबत आणा', 'ग्राहकाची भाषा'],
  Tamil: ['சாதனம்', 'பிரச்சனை', 'எடுத்து வரவும்', 'வாடிக்கையாளர் மொழி'],
  Telugu: ['పరికరం', 'సమస్య', 'తీసుకురండి', 'కస్టమర్ భాష'],
  Kannada: ['ಸಾಧನ', 'ಸಮಸ್ಯೆ', 'ತೆಗೆದುಕೊಂಡು ಬನ್ನಿ', 'ಗ್ರಾಹಕರ ಭಾಷೆ'],
  Malayalam: ['ഉപകരണം', 'പ്രശ്നം', 'കൊണ്ടുവരിക', 'ഉപഭോക്താവിന്റെ ഭാഷ'],
  Bengali: ['যন্ত্র', 'সমস্যা', 'সঙ্গে আনুন', 'গ্রাহকের ভাষা'],
  Assamese: ['যন্ত্ৰ', 'সমস্যা', 'লগত আনিব', 'গ্ৰাহকৰ ভাষা'],
  Gujarati: ['ઉપકરણ', 'સમસ્યા', 'સાથે લાવો', 'ગ્રાહકની ભાષા'],
  Punjabi: ['ਉਪਕਰਣ', 'ਸਮੱਸਿਆ', 'ਨਾਲ ਲਿਆਓ', 'ਗਾਹਕ ਦੀ ਭਾਸ਼ਾ'],
  Odia: ['ଉପକରଣ', 'ସମସ୍ୟା', 'ସାଥିରେ ଆଣନ୍ତୁ', 'ଗ୍ରାହକଙ୍କ ଭାଷା'],
  Urdu: ['آلہ', 'مسئلہ', 'ساتھ لائیں', 'گاہک کی زبان'],
};

export interface BriefInput {
  ticketId: string;
  brand: string;
  applianceType: string;
  modelNumber: string;
  errorCode: string | null;
  issueSummary: string;
  partName: string | null;
  partSku: string | null;
  stockStatus: string;
  techLanguage: string;
  customerLanguage: string;
  citation: string;
}

export function buildTemplateBrief(p: BriefInput): string {
  const [dev, prob, carry, lang] = LABELS[p.techLanguage] || LABELS.English;
  return `[${p.techLanguage}] ${p.ticketId} | ${dev}: ${p.brand} ${p.applianceType} (${p.modelNumber}) | ${prob}: ${p.issueSummary}${p.errorCode ? ` [${p.errorCode}]` : ''} | ${carry}: ${p.partName || 'Inspection kit'} (${p.partSku || 'N/A'}, ${p.stockStatus}) | ${lang}: ${p.customerLanguage} | ${p.citation}`;
}

/** Fire-and-forget: ask Gemini for a natural technician brief, then update the ticket and notify the console. */
export async function refineBriefWithGemini(db: DatabaseSync, p: BriefInput): Promise<void> {
  const res = await generateJson<{ brief: string }>({
    prompt: `Write a short field-technician job brief (max 60 words) in ${p.techLanguage} for ticket ${p.ticketId}.
Device: ${p.brand} ${p.applianceType}, model ${p.modelNumber}. Error code: ${p.errorCode || 'none'}.
Customer complaint: ${p.issueSummary}. Probable part to carry: ${p.partName || 'inspection kit'} (${p.partSku || 'N/A'}, stock ${p.stockStatus}).
Customer speaks ${p.customerLanguage}. Manual reference ${p.citation}.
Keep model numbers, codes and SKU exactly as given. Plain text, no markdown.`,
    schema: { type: Type.OBJECT, properties: { brief: { type: Type.STRING } }, required: ['brief'] },
    timeoutMs: 8000,
  });
  if (!res.ok || !res.data?.brief) return;
  const text = `[${p.techLanguage}] ${res.data.brief.trim()}`;
  db.prepare('UPDATE tickets SET tech_brief_translated = ? WHERE ticket_id = ?').run(text, p.ticketId);
  broadcastEvent('ticket_updated', { ticket_id: p.ticketId, tech_brief_translated: text }, { staffOnly: true });
}
