# Our Bogura (আমাদের বগুড়া)

**Amader Bogura, amader game.** Browser e chola Bangla open-world game (Three.js + Rapier). EVCity engine theke banano; engineering site, EVLab, mission, tour, power line ar agro institute bad deya hoyeche.

> Obostha v0.1: engine + gari, manush, traffic, rail, mall, library, airport, seaport, farm sob chole. Map ekhono EVCity-r puroni 10 x 10 km map. Asol Bogura-r road, nodi, area ar building porer step e ashbe.

## Chalano
```
npm install
npm run dev        # http://localhost:5173
```
Onno command: `npm run build` (typecheck + build, output `dist/`), `npm run preview`, `npm run typecheck`.

## GitHub Pages e publish
1. GitHub e notun repo banao, nam `ourbogura`. Ei folder er sob file `main` branch e push koro.
2. Repo > **Settings > Pages > Source: GitHub Actions** (ekbar-i).
3. **Actions** tab e "Deploy to GitHub Pages" shesh hole game ei thikanay: `https://<username>.github.io/ourbogura/`

## Controls
- Hata: W A S D, Shift dourano, Space lafano, mouse ghorano, wheel zoom, F gari te otha / nama
- Gari: W gas, S brake / pichone, A D steering, Space handbrake, E / Q gear, G auto / manual, R soja kora
- N: je kono gari kache dako, U: boro map, 0: X Z likhe sekhane jao, Tab: settings, M: voice, V: free camera, F3: debug

## Folder
- `src/` game code, `public/` logo, icon, splash chhobi, `index.html`, `vite.config.ts`
- `.github/workflows/deploy.yml` GitHub Pages build
