import { APPLIANCE_TYPES as BASE_TYPES, BRAND_APPLIANCE_MAP as BASE_MAP, CATALOGUED_BRANDS as BASE_BRANDS, type ApplianceTypeDef } from './catalogue.ts';

/** 15 service cities, each with the languages most spoken there (drives personas + technician skills). */
export const CITIES = [
  { city: 'Pune', state: 'Maharashtra', pincodePrefix: '4110', lat: 18.5204, lng: 73.8567, langs: ['Marathi', 'Hinglish', 'Hindi', 'English'] },
  { city: 'Mumbai', state: 'Maharashtra', pincodePrefix: '4000', lat: 19.076, lng: 72.8777, langs: ['Marathi', 'Hinglish', 'Hindi', 'Urdu', 'English'] },
  { city: 'Bengaluru', state: 'Karnataka', pincodePrefix: '5600', lat: 12.9716, lng: 77.5946, langs: ['Kannada', 'English', 'Hindi', 'Tamil', 'Telugu'] },
  { city: 'Delhi', state: 'Delhi', pincodePrefix: '1100', lat: 28.6139, lng: 77.209, langs: ['Hindi', 'Hinglish', 'Punjabi', 'English', 'Urdu'] },
  { city: 'Gurugram', state: 'Haryana', pincodePrefix: '1220', lat: 28.4595, lng: 77.0266, langs: ['Hindi', 'Hinglish', 'Punjabi', 'English'] },
  { city: 'Hyderabad', state: 'Telangana', pincodePrefix: '5000', lat: 17.385, lng: 78.4867, langs: ['Telugu', 'Urdu', 'Hindi', 'English'] },
  { city: 'Chennai', state: 'Tamil Nadu', pincodePrefix: '6000', lat: 13.0827, lng: 80.2707, langs: ['Tamil', 'English', 'Telugu'] },
  { city: 'Kolkata', state: 'West Bengal', pincodePrefix: '7000', lat: 22.5726, lng: 88.3639, langs: ['Bengali', 'Hindi', 'English'] },
  { city: 'Ahmedabad', state: 'Gujarat', pincodePrefix: '3800', lat: 23.0225, lng: 72.5714, langs: ['Gujarati', 'Hindi', 'English'] },
  { city: 'Kochi', state: 'Kerala', pincodePrefix: '6820', lat: 9.9312, lng: 76.2673, langs: ['Malayalam', 'English', 'Tamil'] },
  { city: 'Chandigarh', state: 'Punjab', pincodePrefix: '1600', lat: 30.7333, lng: 76.7794, langs: ['Punjabi', 'Hindi', 'English'] },
  { city: 'Bhubaneswar', state: 'Odisha', pincodePrefix: '7510', lat: 20.2961, lng: 85.8245, langs: ['Odia', 'Hindi', 'English'] },
  { city: 'Guwahati', state: 'Assam', pincodePrefix: '7810', lat: 26.1445, lng: 91.7362, langs: ['Assamese', 'Bengali', 'Hindi', 'English'] },
  { city: 'Lucknow', state: 'Uttar Pradesh', pincodePrefix: '2260', lat: 26.8467, lng: 80.9462, langs: ['Hindi', 'Urdu', 'Hinglish', 'English'] },
  { city: 'Jaipur', state: 'Rajasthan', pincodePrefix: '3020', lat: 26.9124, lng: 75.7873, langs: ['Hindi', 'Hinglish', 'English'] },
] as const;

export type CityDef = (typeof CITIES)[number];

const EXTRA_TYPES: ApplianceTypeDef[] = [
  {
    typeId: 'APP-41', name: 'Gaming Console', category: 'Home Entertainment', expectedLifespanYears: 7, avgRepairMins: 50,
    baseVisitPriceInr: 450, baseServicePriceInr: 900, baseRepairPriceInr: 2600, baseInstallPriceInr: 500, appName: 'PlayHub Companion App',
    parts: [
      { code: 'CON-FAN', name: 'Console Cooling Fan Assembly', basePrice: 1450 },
      { code: 'CON-HDMI', name: 'HDMI 2.1 Port Board', basePrice: 2200 },
      { code: 'CON-PSU', name: 'Internal Power Supply Unit', basePrice: 3400 },
      { code: 'CON-STICK', name: 'Controller Analog Stick Module', basePrice: 650 },
    ],
    errorCodes: [
      { code: 'OVERHEAT-OFF', symptom: 'Console shuts down during games with overheating warning', meaning: 'Dust-blocked vents or fan curve fault', partCode: 'CON-FAN', selfFixable: true, safetyCritical: false, steps: ['Power off the console and unplug it from the wall.', 'Place it upright or flat with 10 cm free space on every side, away from TV cabinets.', 'Blow out the rear and side vents with a soft brush or low-pressure air.', 'Restart and enable Rest Mode cooling in System Settings, then test a game for 15 minutes.'] },
      { code: 'NO-HDMI', symptom: 'TV shows no signal from the console', meaning: 'HDMI handshake or resolution mismatch', partCode: 'CON-HDMI', selfFixable: true, safetyCritical: false, steps: ['Reseat the HDMI cable at both ends and try a different TV HDMI port.', 'Hold the power button for 7 seconds to boot into safe video mode.', 'Choose Change Video Output and select 1080p, then restart.'] },
      { code: 'STICK-DRIFT', symptom: 'Controller moves by itself / analog drift', meaning: 'Worn potentiometer or calibration offset', partCode: 'CON-STICK', selfFixable: true, safetyCritical: false, steps: ['Update the controller firmware from the PlayHub Companion App.', 'Run Controller Calibration in Settings and keep sticks centred.', 'If drift remains after calibration, book stick module replacement.'] },
      { code: 'BLUE-LIGHT', symptom: 'Blue pulsing light, never boots', meaning: 'Mainboard or storage boot failure', partCode: 'CON-PSU', selfFixable: false, safetyCritical: false, steps: [] },
      { code: 'PSU-SMELL', symptom: 'Burning smell or crackling from the console', meaning: 'Power supply component failure', partCode: 'CON-PSU', selfFixable: false, safetyCritical: true, steps: [] },
    ],
  },
  {
    typeId: 'APP-42', name: 'Projector', category: 'Home Entertainment', expectedLifespanYears: 6, avgRepairMins: 55,
    baseVisitPriceInr: 450, baseServicePriceInr: 950, baseRepairPriceInr: 2900, baseInstallPriceInr: 900, appName: 'BeamCast Remote App',
    parts: [
      { code: 'PJ-LAMP', name: 'Projector Lamp / LED Light Engine', basePrice: 4800 },
      { code: 'PJ-FAN', name: 'Lamp Cooling Blower Fan', basePrice: 1100 },
      { code: 'PJ-DMD', name: 'DMD Imaging Chip Board', basePrice: 6200 },
      { code: 'PJ-FILTER', name: 'Intake Dust Filter Set', basePrice: 450 },
    ],
    errorCodes: [
      { code: 'TEMP-LED', symptom: 'Temperature LED on and projector switches off', meaning: 'Clogged intake filter or blocked exhaust', partCode: 'PJ-FILTER', selfFixable: true, safetyCritical: false, steps: ['Switch off and let the projector cool for 20 minutes.', 'Slide out the intake filter and clean it with a soft brush.', 'Keep 30 cm clearance at the exhaust and restart in Eco mode.'] },
      { code: 'NO-SOURCE', symptom: 'Blue screen with No Signal', meaning: 'Input source not selected or cable fault', partCode: 'PJ-DMD', selfFixable: true, safetyCritical: false, steps: ['Press Source on the remote and pick the active HDMI input.', 'Reseat the HDMI cable and test with another device.', 'Set laptop display mode to Duplicate (Windows key + P).'] },
      { code: 'LAMP-RED', symptom: 'Lamp LED blinks red, picture dim or absent', meaning: 'Lamp at end of life', partCode: 'PJ-LAMP', selfFixable: false, safetyCritical: false, steps: [] },
      { code: 'WHITE-DOTS', symptom: 'White dots spread across the image', meaning: 'DMD chip failure', partCode: 'PJ-DMD', selfFixable: false, safetyCritical: false, steps: [] },
      { code: 'LAMP-POP', symptom: 'Loud pop then burning smell', meaning: 'Lamp rupture with hot glass/mercury risk', partCode: 'PJ-LAMP', selfFixable: false, safetyCritical: true, steps: [] },
    ],
  },
  {
    typeId: 'APP-43', name: 'Smart Door Lock', category: 'Smart Home', expectedLifespanYears: 7, avgRepairMins: 45,
    baseVisitPriceInr: 400, baseServicePriceInr: 800, baseRepairPriceInr: 2100, baseInstallPriceInr: 1500, appName: 'SecureHome Lock App',
    parts: [
      { code: 'LK-MOTOR', name: 'Lock Bolt Motor & Gear Assembly', basePrice: 1900 },
      { code: 'LK-FP', name: 'Fingerprint Sensor Module', basePrice: 1600 },
      { code: 'LK-BATT', name: '4xAA Battery Tray & Contacts', basePrice: 350 },
      { code: 'LK-PCB', name: 'Lock Control PCB', basePrice: 2600 },
    ],
    errorCodes: [
      { code: 'LOW-BATT', symptom: 'Lock beeps repeatedly and app shows low battery', meaning: 'Batteries below operating voltage', partCode: 'LK-BATT', selfFixable: true, safetyCritical: false, steps: ['Open the inside battery cover and replace all four AA cells with fresh alkaline ones.', 'Check the battery tray contacts are clean and not bent.', 'Test fingerprint and PIN unlock twice.'] },
      { code: 'FP-FAIL', symptom: 'Fingerprint not recognised', meaning: 'Dirty sensor or degraded enrolment', partCode: 'LK-FP', selfFixable: true, safetyCritical: false, steps: ['Wipe the sensor with a dry microfibre cloth.', 'In the SecureHome Lock App, delete and re-enrol the fingerprint 3 times at slightly different angles.', 'Use PIN or key until re-enrolment succeeds.'] },
      { code: 'APP-UNBIND', symptom: 'Lock shows offline in the app', meaning: 'Bluetooth gateway unpaired', partCode: 'LK-PCB', selfFixable: true, safetyCritical: false, steps: ['Turn on Bluetooth and location on the phone.', 'Stand within 2 metres of the lock and refresh the app.', 'Re-add the gateway using the admin PIN if it still shows offline.'] },
      { code: 'BOLT-JAM', symptom: 'Motor whirs but bolt does not move', meaning: 'Gear assembly or strike plate misalignment', partCode: 'LK-MOTOR', selfFixable: false, safetyCritical: false, steps: [] },
      { code: 'LOCKED-OUT', symptom: 'Locked out with dead lock and no key', meaning: 'Emergency access needed', partCode: 'LK-BATT', selfFixable: false, safetyCritical: true, steps: [] },
    ],
  },
  {
    typeId: 'APP-44', name: 'Hair Dryer & Trimmer', category: 'Personal Care', expectedLifespanYears: 4, avgRepairMins: 30,
    baseVisitPriceInr: 250, baseServicePriceInr: 400, baseRepairPriceInr: 750, baseInstallPriceInr: 0, appName: 'GroomCare App',
    parts: [
      { code: 'PC-BLADE', name: 'Trimmer Blade Set', basePrice: 450 },
      { code: 'PC-BATT', name: 'Rechargeable Li-ion Cell', basePrice: 600 },
      { code: 'PC-HEATER', name: 'Dryer Heating Coil', basePrice: 520 },
      { code: 'PC-MOTOR', name: 'DC Motor', basePrice: 700 },
    ],
    errorCodes: [
      { code: 'BLADE-PULL', symptom: 'Trimmer pulls hair or cuts unevenly', meaning: 'Dirty or dry blades', partCode: 'PC-BLADE', selfFixable: true, safetyCritical: false, steps: ['Switch off and remove the blade head.', 'Brush out hair and rinse if the blade is washable.', 'Add 2 drops of blade oil and run for 10 seconds.'] },
      { code: 'NO-CHARGE', symptom: 'Charging light does not come on', meaning: 'Adapter or contact fault', partCode: 'PC-BATT', selfFixable: true, safetyCritical: false, steps: ['Try a different wall socket and the original adapter.', 'Clean the charging pins with a dry cloth.', 'Charge for 60 minutes before testing again.'] },
      { code: 'DRYER-CUTS', symptom: 'Dryer switches off after a few minutes', meaning: 'Clogged air filter tripping thermal cut-out', partCode: 'PC-HEATER', selfFixable: true, safetyCritical: false, steps: ['Unplug and let it cool for 10 minutes.', 'Twist off the rear filter and remove lint.', 'Use medium heat setting and test again.'] },
      { code: 'NO-HEAT', symptom: 'Dryer blows only cold air', meaning: 'Heating coil open circuit', partCode: 'PC-HEATER', selfFixable: false, safetyCritical: false, steps: [] },
      { code: 'BURN-SMELL', symptom: 'Sparks or burning smell from the dryer', meaning: 'Motor or coil short', partCode: 'PC-MOTOR', selfFixable: false, safetyCritical: true, steps: [] },
    ],
  },
  {
    typeId: 'APP-45', name: 'Water Dispenser', category: 'Kitchen & Cooling', expectedLifespanYears: 8, avgRepairMins: 50,
    baseVisitPriceInr: 350, baseServicePriceInr: 700, baseRepairPriceInr: 1900, baseInstallPriceInr: 500, appName: 'AquaChill App',
    parts: [
      { code: 'WD-COMP', name: 'Cooling Compressor', basePrice: 3200 },
      { code: 'WD-HEATER', name: 'Hot Tank Heater', basePrice: 1100 },
      { code: 'WD-TAP', name: 'Dispensing Tap Set', basePrice: 380 },
      { code: 'WD-THERMO', name: 'Thermostat Sensor', basePrice: 450 },
    ],
    errorCodes: [
      { code: 'NO-HOT', symptom: 'Hot water tap gives cold water', meaning: 'Rear hot switch off or thermostat cut-out', partCode: 'WD-HEATER', selfFixable: true, safetyCritical: false, steps: ['Check the rear red HOT switch is ON.', 'Unplug for 5 minutes to reset the thermal cut-out.', 'Wait 15 minutes after switching on and test the hot tap.'] },
      { code: 'TAP-DRIP', symptom: 'Tap keeps dripping', meaning: 'Worn tap washer or loose tap', partCode: 'WD-TAP', selfFixable: true, safetyCritical: false, steps: ['Unplug the dispenser and remove the bottle.', 'Unscrew the tap anticlockwise and check the rubber washer.', 'Refit hand-tight; book tap replacement if it still drips.'] },
      { code: 'NO-COLD', symptom: 'Cold water not cooling', meaning: 'Compressor or thermostat fault', partCode: 'WD-COMP', selfFixable: false, safetyCritical: false, steps: [] },
      { code: 'TASTE-ODOUR', symptom: 'Water tastes or smells odd', meaning: 'Reservoir needs sanitising', partCode: 'WD-TAP', selfFixable: true, safetyCritical: false, steps: ['Unplug and drain both taps and the rear drain plug.', 'Sanitise the reservoir with food-grade cleaner as per manual.', 'Flush twice with clean water before use.'] },
      { code: 'WATER-SHOCK', symptom: 'Water leaking near the plug or a tingling shock', meaning: 'Water near live parts', partCode: 'WD-THERMO', selfFixable: false, safetyCritical: true, steps: [] },
    ],
  },
];

export const APPLIANCE_TYPES: ApplianceTypeDef[] = [...BASE_TYPES, ...EXTRA_TYPES];

/** Lucide icon name for each appliance type (shared with the frontend). */
export const TYPE_ICONS: Record<string, string> = {
  Television: 'Tv', 'Refrigerator (Single & Double Door)': 'Refrigerator', 'Air Conditioner (Split)': 'AirVent', 'Window AC': 'AirVent',
  Geyser: 'Flame', 'Washing Machine (Top & Front Load)': 'WashingMachine', 'Microwave Oven': 'Microwave', 'Air Fryer': 'CookingPot',
  'Mixer Grinder': 'Blend', 'Induction Cooktop': 'Heater', Dishwasher: 'UtensilsCrossed', 'Water Purifier (RO)': 'GlassWater',
  'Ceiling Fan': 'Fan', 'Table / Pedestal Fan': 'Fan', 'Air Cooler': 'Wind', 'Room Heater': 'Heater', 'LED Light / Smart Bulb': 'Lightbulb',
  'Smart Speaker': 'Speaker', Soundbar: 'Speaker', 'Bluetooth Speaker': 'Speaker', 'TWS Earbuds': 'Headphones', Smartwatch: 'Watch',
  'Fitness Band': 'Activity', 'Mobile Phone': 'Smartphone', Tablet: 'Tablet', Laptop: 'Laptop', Desktop: 'Monitor', Printer: 'Printer',
  'Wi-Fi Router': 'Router', 'Power Bank': 'BatteryCharging', Inverter: 'Zap', UPS: 'BatteryFull', 'Robot Vacuum': 'Bot',
  'Vacuum Cleaner': 'Wind', Iron: 'Shirt', 'Electric Kettle': 'Coffee', Toaster: 'Sandwich', Chimney: 'Factory', 'Air Purifier': 'Leaf',
  'CCTV Camera': 'Cctv', 'Gaming Console': 'Gamepad2', Projector: 'Projector', 'Smart Door Lock': 'LockKeyhole',
  'Hair Dryer & Trimmer': 'Scissors', 'Water Dispenser': 'Droplets',
};

const G: Record<string, string[]> = {
  TV: ['Television'], AC: ['Air Conditioner (Split)', 'Window AC'], SPLIT: ['Air Conditioner (Split)'], REF: ['Refrigerator (Single & Double Door)'],
  WM: ['Washing Machine (Top & Front Load)'], MW: ['Microwave Oven'], DW: ['Dishwasher'], RO: ['Water Purifier (RO)'],
  FAN: ['Ceiling Fan', 'Table / Pedestal Fan'], COOL: ['Air Cooler'], HEAT: ['Room Heater'], GEY: ['Geyser'], LIGHT: ['LED Light / Smart Bulb'],
  KIT: ['Mixer Grinder', 'Induction Cooktop', 'Electric Kettle', 'Toaster'], FRY: ['Air Fryer'], IRON: ['Iron'], CHIM: ['Chimney'],
  AUD: ['Bluetooth Speaker', 'TWS Earbuds'], BAR: ['Soundbar'], SPK: ['Smart Speaker'], WEAR: ['Smartwatch', 'Fitness Band'],
  MOB: ['Mobile Phone', 'Tablet'], PHONE: ['Mobile Phone'], LAP: ['Laptop', 'Desktop'], PRN: ['Printer'], NET: ['Wi-Fi Router'], PB: ['Power Bank'],
  INV: ['Inverter', 'UPS'], VAC: ['Vacuum Cleaner', 'Robot Vacuum'], AIRP: ['Air Purifier'], CAM: ['CCTV Camera'], GAME: ['Gaming Console'],
  PROJ: ['Projector'], LOCK: ['Smart Door Lock'], PC: ['Hair Dryer & Trimmer'], DISP: ['Water Dispenser'],
};

/** Additional catalogued brands: name | price multiplier | origin | type groups. */
const EXTRA_BRAND_SPECS = `
TCL|0.95|China|TV,SPLIT,WM,BAR
Hisense|0.95|China|TV,REF,BAR
Vu|0.9|India|TV,BAR
Thomson|0.85|France|TV,WM,COOL
Toshiba|1.05|Japan|TV,WM,MW
Sharp|1.05|Japan|TV,AIRP,MW
Acer|1.05|Taiwan|LAP,TV,PROJ
Asus|1.1|Taiwan|LAP,PHONE,NET
MSI|1.15|Taiwan|LAP
Microsoft|1.3|USA|LAP,GAME
Nintendo|1.2|Japan|GAME
Blue Star|1.05|India|AC,RO,DISP
Lloyd|0.95|India|AC,TV,WM
Carrier|1.1|USA|AC
Hitachi|1.15|Japan|AC,REF
Mitsubishi Electric|1.25|Japan|SPLIT
O General|1.2|Japan|SPLIT
IFB|1.05|India|WM,MW,DW,CHIM
Midea|0.95|China|SPLIT,WM,DW
Prestige|0.9|India|KIT,FRY,CHIM
Pigeon|0.8|India|KIT
Butterfly|0.85|India|KIT
Preethi|0.9|India|KIT
Sujata|0.9|India|KIT
Usha|0.9|India|FAN,KIT,IRON,HEAT,COOL
Morphy Richards|1.0|UK|KIT,FRY,IRON,MW
Kent|1.0|India|RO,KIT,VAC,DISP
Aquaguard|1.05|India|RO,VAC
Livpure|0.9|India|RO,DISP
A.O. Smith|1.15|USA|GEY,RO
Racold|1.0|Italy|GEY
V-Guard|0.9|India|GEY,FAN,INV
Venus|0.85|India|GEY,FAN
Jaquar|1.1|India|GEY
Atomberg|1.0|India|FAN
Polycab|0.9|India|FAN,LIGHT
Luminous|0.95|India|INV,FAN
Microtek|0.85|India|INV
Exide|0.95|India|INV
APC|1.1|USA|INV
Syska|0.85|India|LIGHT,PC
Wipro|0.9|India|LIGHT,SPK
Halonix|0.8|India|LIGHT
Faber|1.1|Italy|CHIM
Elica|1.1|Italy|CHIM
Hindware|0.95|India|CHIM,GEY
Glen|0.95|India|CHIM,KIT
Kaff|1.0|India|CHIM,DW
Sunflame|0.85|India|CHIM,KIT
Realme|0.85|China|MOB,AUD,WEAR
Vivo|0.95|China|PHONE,AUD
Oppo|0.95|China|PHONE,AUD
Motorola|0.95|USA|PHONE,TV
Nokia|0.9|Finland|PHONE,TV
iQOO|0.95|China|PHONE
Nothing|1.05|UK|PHONE,AUD
Google|1.25|USA|PHONE,SPK
Infinix|0.8|Hong Kong|PHONE,LAP,TV
Tecno|0.8|Hong Kong|PHONE
Lava|0.8|India|PHONE
Honor|0.95|China|PHONE,WEAR
Canon|1.15|Japan|PRN,CAM
Epson|1.1|Japan|PRN,PROJ
Brother|1.05|Japan|PRN
JBL|1.05|USA|AUD,BAR,SPK
Bose|1.4|USA|AUD,BAR,SPK
Sennheiser|1.3|Germany|AUD,BAR
Marshall|1.3|UK|AUD
Zebronics|0.8|India|AUD,BAR,PROJ
Portronics|0.8|India|AUD,PB
Mivi|0.8|India|AUD,BAR
Boult|0.8|India|AUD,WEAR
Amazfit|0.95|China|WEAR
Garmin|1.35|USA|WEAR
Fastrack|0.85|India|WEAR
Titan|1.0|India|WEAR
D-Link|0.9|Taiwan|NET,CAM
Netgear|1.1|USA|NET
Tenda|0.8|China|NET
CP Plus|0.9|India|CAM
Hikvision|1.0|China|CAM
Qubo|0.9|India|CAM,LOCK
Yale|1.15|USA|LOCK
Lavna|0.9|India|LOCK
Dyson|1.5|UK|VAC,AIRP,PC
iRobot|1.3|USA|VAC
Eureka Forbes|1.0|India|VAC,RO,AIRP
Coway|1.15|South Korea|AIRP,RO
Honeywell|1.1|USA|AIRP
Braun|1.15|Germany|PC
Nova|0.75|India|PC,IRON
Vega|0.85|India|PC
BenQ|1.15|Taiwan|PROJ
Atlantis|0.85|India|DISP
Kenstar|0.85|India|COOL,MW
Symphony|0.95|India|COOL,HEAT
`;

export const EXTRA_BRANDS = EXTRA_BRAND_SPECS.trim()
  .split('\n')
  .map((line) => {
    const [name, mult, origin, groups] = line.split('|');
    const types = Array.from(new Set(groups.split(',').flatMap((g) => G[g] || [])));
    return { name, mult: Number(mult), origin, types };
  });

const BASE_ORIGIN: Record<string, string> = {
  Samsung: 'South Korea', LG: 'South Korea', Sony: 'Japan', Apple: 'USA', Daikin: 'Japan', Voltas: 'India', Whirlpool: 'USA', Bosch: 'Germany',
  Panasonic: 'Japan', Haier: 'China', Godrej: 'India', Bajaj: 'India', Havells: 'India', Philips: 'Netherlands', Dell: 'USA', HP: 'USA',
  Lenovo: 'China', boAt: 'India', Noise: 'India', 'Fire-Boltt': 'India', OnePlus: 'China', Xiaomi: 'China', 'TP-Link': 'China', Crompton: 'India', Orient: 'India',
};

/** Extra product lines for original brands so the new categories have coverage. */
const BASE_ADDITIONS: Record<string, string[]> = {
  Sony: ['Gaming Console', 'Projector'], Samsung: ['Smart Door Lock', 'Projector'], Philips: ['Hair Dryer & Trimmer'], Godrej: ['Smart Door Lock'],
  Panasonic: ['Hair Dryer & Trimmer'], Havells: ['Hair Dryer & Trimmer', 'Water Dispenser'], Voltas: ['Water Dispenser'], Xiaomi: ['Projector', 'Hair Dryer & Trimmer'],
  LG: ['Projector'], Haier: ['Water Dispenser'],
};

export const ALL_BRANDS: Array<{ name: string; mult: number; origin: string; types: string[] }> = [
  ...BASE_BRANDS.map((b) => ({
    name: b.name,
    mult: b.mult,
    origin: BASE_ORIGIN[b.name] || 'India',
    types: Array.from(new Set([...(BASE_MAP[b.name] || []), ...(BASE_ADDITIONS[b.name] || [])])),
  })),
  ...EXTRA_BRANDS,
];

/** New / white-label brands with no authorised network: always routed to FixNexus specialists. */
export const UNKNOWN_BRANDS = ['Zentro', 'Kelvix', 'Aurora Home', 'Nuvio', 'Cresta'] as const;
