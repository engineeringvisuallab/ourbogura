# CHANGES: Phone / PC smooth (2026-12-08)

কিছু বাদ দেওয়া হয়নি: সব গাছ, রাস্তা, ফুটপাথ, গাড়ি আগের মতোই আছে। শুধু দূরের জিনিস কম খরচে আঁকা হয়।
Gun (real_gun), spoken English আর EV City step01/02a/02b zip-এর উপরে বানানো।

## মাপ (headless Chrome, Pixel 7 phone emulation, preset low, shadow off, একই spawn)
| | আগে | পরে |
|---|---|---|
| Our Bogura triangles | 7.6 M | 2.7 M |
| Our Bogura draw calls | ~2070 | ~1520 |
| EV City triangles | 2.09 M | 1.58 M |
| EV City draw calls | 858 | 794 |
আসল ফোনে F2 (বা `?perf=1`) দিয়ে Copy report করে মিলিয়ে দেখো।

## কী বদলেছে
1. **গাছ (দুই গেম)** `src/vegetation/TreeChunkBuilder.ts`, `TreeDestruction.ts`: কাছের chunk (500 m) এর সব গাছ আগে ২০০০ triangle এর model এ আঁকা হতো, ৫০০ m দূরেরটাও। এখন ক্যামেরার `Q.treeNearDist` (low 110 / medium 170 / high 260 m) এর ভেতরে detailed model, বাইরে দূরের model (একই গাছ, একই জায়গা, একই রং)। গাছ কাটা (TreeDestruction) নতুন `hideTreeInstance()` দিয়ে চলে।
2. **রাস্তা (শুধু Our Bogura)** `src/bogura/OsmRoadLayer.ts`:
   - ফুটপাথ ছিল ~3 M triangle (প্রতি 2 m এ দুই দিকের quad)। এখন সোজা আর সমতল জায়গায় টুকরোগুলো জোড়া, আর প্রতিটা face শুধু যেদিক থেকে দেখা যায় সেদিকে। দেখতে একই, ~8x কম।
   - সলিড রাস্তার ribbon এ সোজা লাইনের মাঝের বিন্দু বাদ (2.5 cm tolerance)। dash লাইন আগের মতো।
   - 5 km tile কে `Q.roadCell` (625 m) cell এ ভাগ (vertex buffer শেয়ার), পেছনের cell আঁকা হয় না।
3. **দূরের গাড়ি (দুই গেম)** নতুন `src/core/DetailCull.ts`: একটা গাড়ি/বাস/হেলিকপ্টার ~250টা mesh = ২৫০ draw call। `Q.detailCullDist` (low 35 / medium 60 / high 110 m) এর বেশি দূরে গেলে সব parts material অনুযায়ী জোড়া একটা proxy (~10 draw call) আঁকা হয়; কাছে এলে আসল parts সঙ্গে সঙ্গে ফেরে। বাতি / glass / driver কখনো লুকায় না। game এর `visible` flag ছোঁয়া হয় না (layer 30 ব্যবহার)।
4. **ফোনে shadow শুরুতে off** `src/core/ShadowQuality.ts` (+ `isPhone()` in `Quality.ts`): shadow low তে প্রতি ২য় frame এ ~৪০০০ extra draw call হতো = ঝাঁকুনি। Auto ২০ s ভালো চললে নিজে low চেষ্টা করে; settings থেকেও চালু করা যায়।
5. `src/core/Quality.ts`: নতুন field `treeNearDist`, `roadCell`, `detailCullDist` তিন preset এ। `src/core/Engine.ts`: ৩ লাইন (import, `detailCull.update`, `updateTreeLod`)।

## Changed files
Our Bogura: src/core/{Engine,Quality,ShadowQuality,DetailCull(new)}.ts, src/vegetation/{TreeChunkBuilder,TreeDestruction}.ts, src/bogura/OsmRoadLayer.ts
EV City: same without OsmRoadLayer.ts. `npx tsc --noEmit` clean in both.

## পরের ধাপ (এখনো বাকি)
- colliders (Bogura ~35k, EV ~19k) কাছের গুলো শুধু active রাখা
- JS heap Bogura ~0.9-1.2 GB (ফোনে বেশি), EV ~0.47 GB
- EV: city-plot-yards (252k), fill-buildings
