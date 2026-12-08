# Plane / jet / helicopter crash (2026-12-08)

Roktim: "plane ground a ase akte jabe na. bust hoye jabe. player beriye jabe. agun dhore jabe."

Ki hobe ekhon:
- Fighter jet ba passenger biman jodi joral bhabe matite / panite pore (beshi speed, chaka chara, kat hoye, nak niche) -> **bisphoron** (boro fireball + shobdo + 2-3 ta choto bisphoron), tukro tukro ongsho chhite jay.
- Biman ta kalo hoye pore thake, nak matite gethe, ek pakha niche, **agun jole** (fighter ~35 s, biman ~50 s), kalo dhoa ure.
- **Pilot (player) chhite beriye ase** pashe (biman theke ~24 m, jet theke ~10 m), beche thake, hete jete pare. Camera r atke thake na.
- Agun nibhe gele biman/jet airport e nijer jaygay fire ase (abar chalano jay).
- Panite porle: bisphoron + dhoa, biman dube jay, player panite (shatar kate).
- Helicopter: joral bhabe pore (>11 m/s niche) / ulte pore / mati te ghoshe dourale -> bisphoron, kat hoye pore, agun, pilot beriye ase. ~40 s pore helicopter thik hoye shoja hoy.
- Shothik landing (chaka namano, aste, shoja) ager moto e kaj kore.

Files:
- NEW `src/combat/AircraftWreck.ts` (bisphoron, agun, dhoa, tukro, kalo rong, pilot chhite jaowa - shob game e share kora jay)
- `src/airplane/PlayerJet.ts` (crash() - purono 2.6 s freeze + teleport bad)
- `src/aircraft/Helicopter.ts` (crash detect, knockOver)
- `src/aircraft/HelicopterManager.ts` (crash, wreck, eject)
- `src/core/Engine.ts` (crashFx() -> Explosions; PlayerJet + HelicopterManager e deya)
