# New Shandalar

A faithful browser renovation of the 1997 MicroProse *Magic: The Gathering* (Shandalar) RPG — authentic 1997 pixel art, a Rust/WebAssembly MTG rules engine with all 464 classic Pack-0 cards, and tactile desktop, foldable, and mobile play.

**Play live:** **[new-shandalar.vercel.app](https://new-shandalar.vercel.app)**

![New Shandalar Gameplay Showcase](docs/showcase.webp)

---

## What's New & Renovations

### Authentic 1997 Overworld & Full RPG Campaign
- **64×64 Shandalar Continent:** Five mana biomes, 83 landmarks (Major Cities, Villages, Lairs, Shrines, 12 Treasure Dungeons, 5 Elemental Castles, and Arzakon's Sanctum), stitched 1997 dirt-road trails (`roads.webp`), and A* pathfinding with corner-sliding movement.
- **Classic 1997 HUD & Sprites:** Real extracted MicroProse pixel art throughout — animated brass clockwork day-machine, brass compass, 8-direction walking `ego_f`/`ego_m` wizards, roaming monsters, Spell of Dominion town sieges, 5 Elemental Guildlords, 12 World Magics, Tavern Wise Man rumors, and the Arzakon banishment endgame.
- **Isometric Dungeons & Castles:** Multi-room isometric dungeon crawls rendered with the original 1997 cavern, crypt, volcanic, and elemental castle tilesets, scouted golden `?` clue scrolls, carry-over life, and dungeon advantage rules.

### Real MTG Rules Engine in Rust & WebAssembly
- **464 Classic 1997 Pack-0 Cards:** Complete canonical Shandalar card pool including Power Nine, dual lands, ante cards, and all **12 Astral** (`PAST`) cards.
- **Native Rust/WASM Core (`~1.28 MB` Brotli):** Compiled from [`crates/shandalar-wasm`](crates/shandalar-wasm) with zero `SharedArrayBuffer` requirement, running inside a dedicated Web Worker with a deterministic tactical AI, London Mulligan, CR 729.1 Undo Mana, and mid-duel IndexedDB save/restore.

### Tactile Duel UX & Mobile / Foldable Support
- **Direct Tabletop Gestures:** Drag-to-reorder your hand (with a 180 ms touch hold threshold), drag upward to play lands, cast spells, target, declare attackers, or assign blockers, and long-press (or hover on desktop) for instant full-card Zoom.
- **Fast Default Flow + Expert Control:** Single-action auto-mana tapping and smart auto-resolve keep turns snappy, with an optional **Hold Priority** toggle (`Ctrl` or Duel Menu) for full step-by-step control.
- **Responsive Across Form Factors:** Tailored layouts for desktop (`1440×900` / `1280×720`), foldables (`768×820`), and phones (`390×844`).

### Dual Card View: Classic Full Card + Vector Frame (Cut Art)
- **Classic Full Card (Default):** Full classic Scryfall card scans rendered in authentic 5:7 proportions.
- **Vector Frame — Cut Art (Opt-in):** Switch live at any time from **Title Settings**, **Overworld Menu**, **Duel Pause Menu**, or the **Deck Builder toolbar**. Pairs crisp `art_crop` artwork with a sharp 1997 SVG/HTML frame, inline SVG mana pips, and original `Goudy Medieval` / `MPlantin` typography.

### Fast, Chunked Media Delivery
- **Single-Source Optimized Assets:** All 98 active 1997 sprite sheets and screens are stored as pixel-exact lossless WebP, all 4 authentic MTG fonts as Full WOFF2, and all 13 music/voice tracks as dual-codec Ogg Opus + AAC M4A for seamless Web Audio looping.
- **Lean Cold Boot & Aggressive Caching:** Route-based code splitting keeps the cold Title load around ~215 KB, with zero speculative shop or deck card preloads, content-hashed immutable CDN assets (`Cache-Control: immutable`), and a revisioned browser `Cache API` store for card art.

---

## Quick Start

### Prerequisites
- [Node.js](https://nodejs.org/) 20+
- [pnpm](https://pnpm.io/) 10+

### Local Development & Production Build

```bash
pnpm install
pnpm dev
```

To typecheck, stage content-hashed media, and build the static production bundle into `dist/`:

```bash
pnpm typecheck && pnpm build
pnpm preview
```

### Rebuilding the Rust/WASM Engine (Optional)

The prebuilt engine binary is committed at [`public/wasm/shandalar_engine.wasm`](public/wasm/shandalar_engine.wasm), so Rust is not required to run or build the web app. If you modify the rules engine or AI in [`crates/shandalar-wasm`](crates/shandalar-wasm), rebuild it with the `wasm32-unknown-unknown` target:

```bash
rustup target add wasm32-unknown-unknown
cd crates/shandalar-wasm
cargo build --package shandalar-wasm --target wasm32-unknown-unknown --release
cp target/wasm32-unknown-unknown/release/shandalar_wasm.wasm ../../public/wasm/shandalar_engine.wasm
```

---

## Sources, Inspiration & Credits

- **Original Game:** *Magic: The Gathering* (1997, MicroProse / Sid Meier's team)
- **1997 Asset Preservation & Extractors:** [`ShandalarMagic/Shandalar`](https://github.com/ShandalarMagic/Shandalar) community preservation project and `mp_pic_tools` (`.PIC`/`.SPR` format documentation)
- **MTG Rules Engine:** [`smallchao/SA-engine`](https://github.com/smallchao/SA-engine) (Rust MTG engine compiled to WebAssembly)
- **Card Art & Data:** [Scryfall](https://scryfall.com) (`normal` and `art_crop` card artwork CDN) and the 1997 MicroProse Shandalar card set manifest
- **Tactile Battle UX & Cut-Art Inspiration:** Emberturn (`mtg-puzzle`) tactile card gestures and compact card layout concepts
- **Tech Stack:** TypeScript, Vite 6, PixiJS 8, Rust + WebAssembly, Web Audio API

---

## Disclaimer

This is a non-commercial fan preservation and technical renovation project. *Magic: The Gathering*, card names, and card artwork are trademarks and copyrights of Wizards of the Coast LLC.
