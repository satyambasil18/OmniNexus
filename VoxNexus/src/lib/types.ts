export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface AuthUser {
  role: 'USER' | 'ADMIN' | 'AGENT';
  username: string;
  displayName: string;
  staffId?: string;
  customer?: Row;
}

export interface Meta {
  languages: Array<{ code: string; label: string; nativeLabel: string; bcp47: string; region: 'AUTO' | 'INDIA' | 'GLOBAL'; script: string }>;
  techLanguages: string[];
  cities: Array<{ city: string; state: string; langs: string[] }>;
  applianceTypes: Array<{ name: string; category: string; icon: string }>;
  brands: Array<{ name: string; is_catalogued: number; origin: string }>;
  helpline: { helpline: string; hours: string; whatsapp: string; email: string; emergency_note: string; demo_notice: string };
  demoMode: boolean;
  personas: Array<{ username: string; password: string; name: string; city: string; language: string; plan: string; tagline: string }>;
  staff: Array<{ username: string; password: string; displayName: string; role: string }>;
}

export type TurnState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'interrupted' | 'reconnecting' | 'error';

export interface TranscriptItem {
  id: string;
  speaker: 'USER' | 'AI' | 'SYSTEM' | 'AGENT';
  text: string;
  language?: string;
  final?: boolean;
  at: string;
  tools?: string[];
  cutOff?: boolean;
}
