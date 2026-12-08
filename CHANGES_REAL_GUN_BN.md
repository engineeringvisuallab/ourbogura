# Real gun shooting (2026-12-08)

Changed files (only these 7, copy over the game, same paths):
- src/combat/GunAudio.ts      : real gunshot sound (crack + boom + echo tail, 10 gun er alada awaj, dure guli deri te shona jay, brass case er tinkle, hit sound)
- src/combat/CombatEffects.ts : yellow tracer line BAD; real muzzle flash + gun smoke, dust/spark, bullet hole, blood spray, lash er niche blood pool
- src/combat/CombatSystem.ts  : damage x1.4 (2-3 body shot e mara), recoil (camera upore lafay), hit sound, bullet hole
- src/people/PeopleManager.ts : headshot = sathe sathe mara, guli lagle ektu dhakka khay, kill hole blood pool
- src/people/PersonModel.ts   : real death: guli je dik theke ase tar ulta dike pore (samne theke = chit, pichon theke = upur, pash theke = kaat), hatu bhenge pore, matite lege ektu lafay; headshot e sathe sathe pore
- src/camera/OrbitCamera.ts   : crosshair player er 2 pashe: dane ghurle dane kandh, bame ghurle bame kandh (smooth slide)
- src/ui/HUD.ts               : gun crosshair 4 ta dag, guli korle chorai jay (recoil), abar choto hoy

Line endings same as before (CRLF/LF). tsc --noEmit pass.
