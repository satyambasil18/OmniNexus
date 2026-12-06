/**
 * Login-able demo personas (customers) and support staff.
 * Each persona speaks a different language and lives in a different city so judges can
 * try the auto language switching and city-specific technician matching.
 * All people are fictional; passwords are demo-only and listed in the README.
 */
export interface PersonaDevice {
  brand: string;
  type: string;
  model: string; // 'AUTO' = first catalogue model for brand x type
  serial?: string;
  purchaseDaysAgo?: number;
  warrantyEndOffsetDays?: number; // relative to today (negative = expired)
  nickname?: string;
  room?: string;
  usage?: 'LIGHT' | 'MODERATE' | 'HEAVY';
  lastServiceDaysAgo?: number | null;
  extended?: { endOffsetDays: number; provider: string } | null;
}

export interface Persona {
  customerId: string;
  username: string;
  password: string;
  name: string;
  city: string;
  address: string;
  language: string;
  plan: 'FREE' | 'CARE_PLUS' | 'CARE_MAX';
  tagline: string;
  devices: PersonaDevice[];
}

export const PERSONAS: Persona[] = [
  {
    customerId: 'CUST-001', username: 'satyam', password: 'satyam123', name: 'Satyam Gupta', city: 'Gurugram', address: 'Flat 1204, Tower B, DLF Phase 4, Gurugram', language: 'Hinglish', plan: 'CARE_PLUS',
    tagline: 'Hinglish speaker, 8 devices, AC warranty ends soon',
    devices: [
      { brand: 'Daikin', type: 'Air Conditioner (Split)', model: 'FTKM50TV16U', serial: 'DK24IN990412', purchaseDaysAgo: 346, warrantyEndOffsetDays: 19, nickname: 'Bedroom AC', room: 'Bedroom', usage: 'HEAVY', lastServiceDaysAgo: 210 },
      { brand: 'LG', type: 'Washing Machine (Top & Front Load)', model: 'FHM1207SDM', serial: 'LG21IN774108', purchaseDaysAgo: 1284, warrantyEndOffsetDays: -554, nickname: 'Washer', room: 'Utility area', usage: 'MODERATE', lastServiceDaysAgo: 400 },
      { brand: 'TP-Link', type: 'Wi-Fi Router', model: 'ARCHER-C6-V4', serial: 'TP24IN441289', purchaseDaysAgo: 180, warrantyEndOffsetDays: 186, nickname: 'Home Wi-Fi', room: 'Living room', usage: 'HEAVY', lastServiceDaysAgo: null },
      { brand: 'Havells', type: 'Geyser', model: 'MONZA-EC-25L', serial: 'HV23IN332819', purchaseDaysAgo: 279, warrantyEndOffsetDays: 451, nickname: 'Bathroom geyser', room: 'Bathroom', usage: 'MODERATE', lastServiceDaysAgo: 120 },
      { brand: 'Samsung', type: 'Refrigerator (Single & Double Door)', model: 'RT28C3032S8', serial: 'SA23IN120998', purchaseDaysAgo: 640, warrantyEndOffsetDays: 90, nickname: 'Kitchen fridge', room: 'Kitchen', usage: 'HEAVY', lastServiceDaysAgo: 300 },
      { brand: 'Sony', type: 'Television', model: 'KD-55X74L', serial: 'SO23IN667201', purchaseDaysAgo: 820, warrantyEndOffsetDays: -90, nickname: 'Living room TV', room: 'Living room', usage: 'MODERATE', lastServiceDaysAgo: null, extended: { endOffsetDays: 275, provider: 'SureShield Protect' } },
      { brand: 'HP', type: 'Printer', model: 'SMART-TANK-580', serial: 'HP22IN501776', purchaseDaysAgo: 1000, warrantyEndOffsetDays: -270, nickname: 'Study printer', room: 'Study', usage: 'LIGHT', lastServiceDaysAgo: null },
      { brand: 'boAt', type: 'TWS Earbuds', model: 'AIRDOPES-141', serial: 'BO24IN880431', purchaseDaysAgo: 75, warrantyEndOffsetDays: 290, nickname: 'Earbuds', room: 'Bedroom', usage: 'HEAVY', lastServiceDaysAgo: null },
      { brand: 'Dell', type: 'Mouse', model: 'MS116-OPTICAL', serial: 'DL25IN749310', purchaseDaysAgo: 95, warrantyEndOffsetDays: 270, nickname: 'Dell Mouse MS116 Optical', room: 'Study', usage: 'MODERATE', lastServiceDaysAgo: null },
    ],
  },
  {
    customerId: 'CUST-002', username: 'arjun', password: 'arjun123', name: 'Arjun Gowda', city: 'Bengaluru', address: '42, 5th Cross, Indiranagar, Bengaluru', language: 'Kannada', plan: 'FREE',
    tagline: 'Kannada, work-from-home laptop and router',
    devices: [
      { brand: 'Dell', type: 'Laptop', model: 'INSPIRON-5430', purchaseDaysAgo: 420, nickname: 'Work laptop', room: 'Study', usage: 'HEAVY' },
      { brand: 'TP-Link', type: 'Wi-Fi Router', model: 'ARCHER-C6-V4', purchaseDaysAgo: 700, nickname: 'Router', room: 'Living room', usage: 'HEAVY' },
      { brand: 'Kent', type: 'Water Purifier (RO)', model: 'GRAND-PLUS-RO', purchaseDaysAgo: 900, nickname: 'RO purifier', room: 'Kitchen', usage: 'HEAVY', lastServiceDaysAgo: 260 },
      { brand: 'Atomberg', type: 'Ceiling Fan', model: 'RENESA-PLUS-1200', purchaseDaysAgo: 300, nickname: 'Hall fan', room: 'Living room' },
      { brand: 'Sony', type: 'Gaming Console', model: 'PS5-SLIM-CFI2008', purchaseDaysAgo: 150, nickname: 'PS5', room: 'Living room', usage: 'HEAVY' },
    ],
  },
  {
    customerId: 'CUST-003', username: 'meena', password: 'meena123', name: 'Meenakshi Iyer', city: 'Chennai', address: '7, Besant Avenue, Adyar, Chennai', language: 'Tamil', plan: 'CARE_MAX',
    tagline: 'Tamil, Care Max, family of 5',
    devices: [
      { brand: 'Blue Star', type: 'Air Conditioner (Split)', model: 'IC518DNU', purchaseDaysAgo: 760, nickname: 'Hall AC', room: 'Living room', usage: 'HEAVY', lastServiceDaysAgo: 200 },
      { brand: 'Voltas', type: 'Window AC', model: '183-VECTRA-ELITE', purchaseDaysAgo: 1900, nickname: 'Old window AC', room: 'Bedroom', usage: 'HEAVY', lastServiceDaysAgo: 500 },
      { brand: 'Bosch', type: 'Dishwasher', model: 'SMS66GI01I', purchaseDaysAgo: 650, nickname: 'Dishwasher', room: 'Kitchen' },
      { brand: 'Prestige', type: 'Induction Cooktop', model: 'PIC-20-V3', purchaseDaysAgo: 200, nickname: 'Induction', room: 'Kitchen' },
      { brand: 'Samsung', type: 'Television', model: 'AUTO', purchaseDaysAgo: 1100, nickname: 'Bedroom TV', room: 'Bedroom' },
    ],
  },
  {
    customerId: 'CUST-004', username: 'rahul', password: 'rahul123', name: 'Rahul Verma', city: 'Delhi', address: 'C-14, Lajpat Nagar II, New Delhi', language: 'Hindi', plan: 'FREE',
    tagline: 'Hindi, summer AC and cooler issues',
    devices: [
      { brand: 'LG', type: 'Air Conditioner (Split)', model: 'AUTO', purchaseDaysAgo: 330, warrantyEndOffsetDays: 35, nickname: 'Bedroom AC', room: 'Bedroom', usage: 'HEAVY' },
      { brand: 'Symphony', type: 'Air Cooler', model: 'AUTO', purchaseDaysAgo: 1500, nickname: 'Desert cooler', room: 'Balcony' },
      { brand: 'Bajaj', type: 'Geyser', model: 'AUTO', purchaseDaysAgo: 1200, nickname: 'Geyser', room: 'Bathroom' },
      { brand: 'Xiaomi', type: 'Mobile Phone', model: 'REDMI-NOTE-13-PRO', purchaseDaysAgo: 220, nickname: 'My phone', room: 'Bedroom', usage: 'HEAVY' },
      { brand: 'Whirlpool', type: 'Refrigerator (Single & Double Door)', model: 'AUTO', purchaseDaysAgo: 2400, nickname: 'Fridge', room: 'Kitchen', usage: 'HEAVY' },
    ],
  },
  {
    customerId: 'CUST-005', username: 'sneha', password: 'sneha123', name: 'Sneha Banerjee', city: 'Kolkata', address: '18B, Ballygunge Place, Kolkata', language: 'Bengali', plan: 'CARE_PLUS',
    tagline: 'Bengali, smart home and printer',
    devices: [
      { brand: 'Canon', type: 'Printer', model: 'PIXMA-G3770', purchaseDaysAgo: 1100, nickname: 'Printer', room: 'Study', usage: 'LIGHT' },
      { brand: 'Philips', type: 'Air Fryer', model: 'HD9252-90', purchaseDaysAgo: 90, nickname: 'Air fryer', room: 'Kitchen' },
      { brand: 'Yale', type: 'Smart Door Lock', model: 'YDME-100-NXT', purchaseDaysAgo: 160, nickname: 'Front door lock', room: 'Entrance' },
      { brand: 'Haier', type: 'Washing Machine (Top & Front Load)', model: 'AUTO', purchaseDaysAgo: 540, nickname: 'Washer', room: 'Utility area' },
    ],
  },
  {
    customerId: 'CUST-006', username: 'kiran', password: 'kiran123', name: 'Kiran Reddy', city: 'Hyderabad', address: 'Plot 66, Jubilee Hills, Hyderabad', language: 'Telugu', plan: 'FREE',
    tagline: 'Telugu, home theatre setup',
    devices: [
      { brand: 'Epson', type: 'Projector', model: 'EH-TW750', purchaseDaysAgo: 500, nickname: 'Home theatre projector', room: 'Living room' },
      { brand: 'Sony', type: 'Television', model: 'KD-55X74L', purchaseDaysAgo: 300, nickname: 'TV', room: 'Bedroom' },
      { brand: 'JBL', type: 'Soundbar', model: 'AUTO', purchaseDaysAgo: 420, nickname: 'Soundbar', room: 'Living room' },
      { brand: 'Daikin', type: 'Air Conditioner (Split)', model: 'AUTO', purchaseDaysAgo: 1460, nickname: 'Hall AC', room: 'Living room', usage: 'HEAVY', lastServiceDaysAgo: 380 },
    ],
  },
  {
    customerId: 'CUST-007', username: 'farhan', password: 'farhan123', name: 'Farhan Shaikh', city: 'Mumbai', address: '303, Sea Breeze, Bandra West, Mumbai', language: 'Urdu', plan: 'FREE',
    tagline: 'Urdu / Hindi, iPhone and kitchen',
    devices: [
      { brand: 'Apple', type: 'Mobile Phone', model: 'IPHONE-15-128', purchaseDaysAgo: 400, nickname: 'iPhone', room: 'Bedroom', usage: 'HEAVY' },
      { brand: 'IFB', type: 'Microwave Oven', model: 'AUTO', purchaseDaysAgo: 900, nickname: 'Microwave', room: 'Kitchen' },
      { brand: 'Faber', type: 'Chimney', model: 'AUTO', purchaseDaysAgo: 700, nickname: 'Chimney', room: 'Kitchen', lastServiceDaysAgo: 330 },
      { brand: 'Godrej', type: 'Refrigerator (Single & Double Door)', model: 'AUTO', purchaseDaysAgo: 260, nickname: 'Fridge', room: 'Kitchen' },
    ],
  },
  {
    customerId: 'CUST-008', username: 'anita', password: 'anita123', name: 'Anita Nair', city: 'Kochi', address: 'Villa 9, Kakkanad, Kochi', language: 'Malayalam', plan: 'FREE',
    tagline: 'Malayalam, monsoon-ready home',
    devices: [
      { brand: 'Livpure', type: 'Water Purifier (RO)', model: 'AUTO', purchaseDaysAgo: 700, nickname: 'RO', room: 'Kitchen', lastServiceDaysAgo: 250 },
      { brand: 'Luminous', type: 'Inverter', model: 'AUTO', purchaseDaysAgo: 1300, nickname: 'Inverter', room: 'Utility area' },
      { brand: 'Usha', type: 'Ceiling Fan', model: 'AUTO', purchaseDaysAgo: 2000, nickname: 'Bedroom fan', room: 'Bedroom' },
      { brand: 'Panasonic', type: 'Washing Machine (Top & Front Load)', model: 'AUTO', purchaseDaysAgo: 450, nickname: 'Washer', room: 'Utility area' },
    ],
  },
  {
    customerId: 'CUST-009', username: 'jignesh', password: 'jignesh123', name: 'Jignesh Patel', city: 'Ahmedabad', address: '12, Satellite Road, Ahmedabad', language: 'Gujarati', plan: 'CARE_PLUS',
    tagline: 'Gujarati, runs a small shop',
    devices: [
      { brand: 'Voltas', type: 'Water Dispenser', model: 'AUTO', purchaseDaysAgo: 320, nickname: 'Shop water dispenser', room: 'Office' },
      { brand: 'APC', type: 'UPS', model: 'AUTO', purchaseDaysAgo: 800, nickname: 'Billing UPS', room: 'Office' },
      { brand: 'Lenovo', type: 'Desktop', model: 'AUTO', purchaseDaysAgo: 1000, nickname: 'Billing PC', room: 'Office', usage: 'HEAVY' },
      { brand: 'CP Plus', type: 'CCTV Camera', model: 'AUTO', purchaseDaysAgo: 600, nickname: 'Shop CCTV', room: 'Office' },
    ],
  },
  {
    customerId: 'CUST-010', username: 'harpreet', password: 'harpreet123', name: 'Harpreet Kaur', city: 'Chandigarh', address: 'House 221, Sector 35, Chandigarh', language: 'Punjabi', plan: 'FREE',
    tagline: 'Punjabi, winter heater and geyser',
    devices: [
      { brand: 'Racold', type: 'Geyser', model: 'AUTO', purchaseDaysAgo: 1500, nickname: 'Geyser', room: 'Bathroom', lastServiceDaysAgo: 600 },
      { brand: 'Usha', type: 'Room Heater', model: 'AUTO', purchaseDaysAgo: 400, nickname: 'Heater', room: 'Bedroom' },
      { brand: 'OnePlus', type: 'Mobile Phone', model: 'AUTO', purchaseDaysAgo: 500, nickname: 'Phone', room: 'Bedroom' },
    ],
  },
  {
    customerId: 'CUST-011', username: 'subha', password: 'subha123', name: 'Subhashree Mohanty', city: 'Bhubaneswar', address: 'Plot 14, Saheed Nagar, Bhubaneswar', language: 'Odia', plan: 'FREE',
    tagline: 'Odia, first smart TV',
    devices: [
      { brand: 'TCL', type: 'Television', model: 'AUTO', purchaseDaysAgo: 60, nickname: 'Smart TV', room: 'Living room' },
      { brand: 'Crompton', type: 'Ceiling Fan', model: 'AUTO', purchaseDaysAgo: 900, nickname: 'Fan', room: 'Bedroom' },
      { brand: 'Pigeon', type: 'Electric Kettle', model: 'AUTO', purchaseDaysAgo: 300, nickname: 'Kettle', room: 'Kitchen' },
    ],
  },
  {
    customerId: 'CUST-012', username: 'bhaskar', password: 'bhaskar123', name: 'Bhaskar Baruah', city: 'Guwahati', address: 'Lane 3, Zoo Road, Guwahati', language: 'Assamese', plan: 'FREE',
    tagline: 'Assamese, inverter and fridge',
    devices: [
      { brand: 'Microtek', type: 'Inverter', model: 'AUTO', purchaseDaysAgo: 700, nickname: 'Inverter', room: 'Utility area' },
      { brand: 'Haier', type: 'Refrigerator (Single & Double Door)', model: 'AUTO', purchaseDaysAgo: 1000, nickname: 'Fridge', room: 'Kitchen' },
      { brand: 'Realme', type: 'Mobile Phone', model: 'AUTO', purchaseDaysAgo: 200, nickname: 'Phone', room: 'Bedroom' },
    ],
  },
  {
    customerId: 'CUST-013', username: 'aisha', password: 'aisha123', name: 'Aisha Siddiqui', city: 'Lucknow', address: 'Gomti Nagar, Lucknow', language: 'Hindi', plan: 'FREE',
    tagline: 'Hindi + Urdu, new-brand appliances',
    devices: [
      { brand: 'Zentro', type: 'Air Fryer', model: 'ZEN-AF-55', purchaseDaysAgo: 120, nickname: 'Air fryer (new brand)', room: 'Kitchen' },
      { brand: 'Kelvix', type: 'Air Cooler', model: 'KLX-COOL-40', purchaseDaysAgo: 300, nickname: 'Cooler (new brand)', room: 'Bedroom' },
      { brand: 'Samsung', type: 'Washing Machine (Top & Front Load)', model: 'AUTO', purchaseDaysAgo: 700, nickname: 'Washer', room: 'Utility area' },
    ],
  },
  {
    customerId: 'CUST-014', username: 'emily', password: 'emily123', name: 'Emily Carter', city: 'Bengaluru', address: 'Prestige Shantiniketan, Whitefield, Bengaluru', language: 'English', plan: 'CARE_PLUS',
    tagline: 'English (expat), tries Spanish and French too',
    devices: [
      { brand: 'Apple', type: 'Laptop', model: 'AUTO', purchaseDaysAgo: 300, nickname: 'MacBook', room: 'Study', usage: 'HEAVY' },
      { brand: 'Dyson', type: 'Air Purifier', model: 'AUTO', purchaseDaysAgo: 400, nickname: 'Purifier', room: 'Bedroom' },
      { brand: 'Bose', type: 'Soundbar', model: 'AUTO', purchaseDaysAgo: 250, nickname: 'Soundbar', room: 'Living room' },
      { brand: 'Nintendo', type: 'Gaming Console', model: 'AUTO', purchaseDaysAgo: 500, nickname: 'Switch', room: 'Living room' },
    ],
  },
];

/** Legacy demo login kept for the original pitch video: user/user -> Satyam. */
export const LEGACY_USER_ALIAS = { username: 'user', password: 'user', customerId: 'CUST-001' };

export const STAFF = [
  { staffId: 'STF-001', username: 'admin', password: '12345', displayName: 'Ravi Menon (Support Lead)', role: 'ADMIN' as const, languages: ['English', 'Hindi', 'Malayalam'] },
  { staffId: 'STF-002', username: 'agent.neha', password: 'neha123', displayName: 'Neha Kulkarni (Support Agent)', role: 'AGENT' as const, languages: ['Marathi', 'Hindi', 'English'] },
  { staffId: 'STF-003', username: 'agent.vikram', password: 'vikram123', displayName: 'Vikram Rao (Support Agent)', role: 'AGENT' as const, languages: ['Kannada', 'Telugu', 'English'] },
];
