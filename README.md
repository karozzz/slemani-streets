# Slemani Streets

A 3D open-world browser game set in Sulaymaniyah (Slemani), Kurdistan: walk, drive and explore real streets and landmarks, in Sorani
Kurdish and English. Made by **Outlier Devs** (Karoz · [karoz.codes](https://karoz.codes) and Rawa ·
[rawadara.com](https://rawadara.com)).

We no longer host the game ourselves. This is the full source: download it and run or host your own copy.

## Play on your computer

You need [Node.js](https://nodejs.org) 20.19 or newer.

```sh
npm ci
npm run dev
```

Open the address it prints (usually http://localhost:5173).

## Host it yourself

```sh
npm ci
npm run build
```

Upload the `dist/` folder (about 150–250 MB, mostly map data) to any static host, at the root of a domain or
subdomain: Cloudflare Pages, Netlify, Vercel and similar all work. No server or keys are needed: everyone plays as
a guest and progress is saved in their browser.

Google sign-in with cloud saves is optional and needs a Cloudflare Worker + D1 database: see [SETUP.md](SETUP.md).

## Licence

The code is MIT ([LICENSE](LICENSE)). The map data is derived from OpenStreetMap (ODbL 1.0) and other open datasets;
those, and every model, texture and sound with its licence, are listed in [docs/CREDITS.md](docs/CREDITS.md).
