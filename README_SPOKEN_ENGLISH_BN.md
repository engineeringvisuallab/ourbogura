# Spoken English (দুই গেমেই) — খেলতে খেলতে ইংরেজি বলা শেখা

## কী আছে
- **153টা everyday dialogue** (প্রতিটা ৮–১০ লাইন): Hospital (8), Mall (10), Lift/Escalator (5), Fuel/CNG/EV charge (5), Transport (12: bus, rickshaw, train, airport ...), School (10), Home (10), Food (8), Bank/Office (8), Health (5), Friends (10), Weather (5), Travel/Hotel (8), Bazaar (8), Emergency (8), Phone (6), Community (8), Work (6), Hobby (5), Animals (4), Service (4)।
- **20টা engineering meeting** (kick-off, daily coordination, toolbox safety talk, concrete test, cost, delay, client, variation, procurement, risk, environment, commissioning, crack, electrical load, BIM, traffic plan, monsoon, close-out ...)।
- **33টা site-visit talk**: engineering site এ ঢুকলেই নিজে থেকে শুরু: একজন Site Engineer (নীল শার্ট, হলুদ হেলমেট) প্লেয়ারের সামনে এসে দাঁড়ায় এবং বলে
  "Assalamualaikum! Welcome to <site name>." তারপর ধীরে ধীরে প্রশ্ন-উত্তর। প্রতিবার একই site এ গেলে নতুন talk (প্রথমে সেই site এর বিশেষ talk, তারপর safety / progress / quality / store / survey ...)।
- প্রতিটা লাইন **লেখা + ভয়েস** (ব্রাউজারের English voice, ফাইল লাগে না)। "You" এর লাইনের পর একটু থামে: "🎤 Your turn: say it now!" — বাচ্চা নিজে বলে।
- বোতাম: ⏮ ⏸ 🔁 Repeat ⏭ 🐢 Slow ✕ Close। শেষ করা dialogue এ ✅ থাকে (localStorage)।
- স্ক্রিনের বাঁ দিকে **🗣️ English** বোতাম (বা ` কী): পুরো লাইব্রেরি + search। Hospital / Mall / Station / Fuel station এর কাছে গেলে হলুদ চিপ: "practise English here!" — খুললে "Near you" তে সেই জায়গার dialogue আগে আসে।
- M (mute) চালু থাকলে শুধু লেখা চলে।

## কোন site এ auto শুরু হয়
- **EV City**: সব ENGINEERING_AREAS (২৫টা) + সব INFRA_PLACEMENTS (SWTP, STP, pump station, aircraft factory ...)। গেম চালুর সময় এই লিস্ট দুটো পড়ে নেয়, তাই **নতুন engineering site / area যোগ হলে কোনো কোড বদলানো ছাড়াই তার talk চলবে** (নাম না থাকলে id থেকে নাম বানায়; tag দেখে মানানসই talk বাছে)।
- **Our Bogura**: Bogura Railway Station, Santahar Junction ও অন্য স্টেশন, ঘাট (Jamuna Ghat Sariakandi, Bahadurabad, Sirajganj ...), Bogura Airport, Military Air Base, Satmatha Junction, SZMC Hospital, হাইওয়ে ওভারপাস।
- নতুন ব্রিজ / ফ্লাইওভার / ইন্টারচেঞ্জ: যেকোনো ফাইল থেকে
  `import { registerEnglishSite } from '../english'; registerEnglishSite({ id: 'bridge-07', name: 'the Karatoya Bridge', kind: 'site', x, z, r: 200, tags: ['bridge'] });`
  অথবা `window.__spokenEnglish.registerSite({...})`।

## ফাইল (কোন শেয়ার্ড ফাইলে কী বদলেছে)
- নতুন ফোল্ডার: `src/english/` (index.ts, Dialogues.ts, DialogueBox.ts, EnglishMenu.ts, Speech.ts, sites.ts, data/*.ts)। EV City আর Bogura তে শুধু `sites.ts` আলাদা।
- **শুধু একটা শেয়ার্ড ফাইল বদলেছে: `src/main.ts`**, `.then((engine) => {` এর ঠিক পরে ২ লাইন:
  ```ts
  // Spoken English dialogues (text + voice, site-visit talks at the engineering sites): self-contained module, src/english
  void import('./english').then((m) => m.installSpokenEnglish(engine)).catch((e) => console.warn('[english]', e));
  ```
  অন্য থ্রেডের নতুন main.ts থাকলে পুরো ফাইল না বদলে শুধু এই ২ লাইন বসালেই হবে।
- শুধু পড়ে (বদলায় না): engineering/InfraSites, city/EngineeringZones, parking/RoadStationSites, mall/MallSite, rail/RailPlan (EV City); bogura/EvcPlaces, BoguraRailData, roads/BoguraOverpassData (Bogura); people (PersonModel), core/Config।

## টেস্ট
- `tsc --noEmit` দুই গেমেই পাস।
- ব্রাউজারে: EV City তে Dam এ ঢুকলে "Assalamualaikum! Welcome to the Dam and Hydropower Station." শুরু হয়; Bogura স্টেশনের প্ল্যাটফর্মে "Welcome to Bogura Railway Station." — engineer প্ল্যাটফর্মের উপর দাঁড়িয়ে প্লেয়ারের দিকে মুখ করে।
