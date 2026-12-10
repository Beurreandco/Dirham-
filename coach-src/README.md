# Sable — coaching studio

A private app for a personal trainer who works one-on-one: a profile for each client with
workouts, live sessions, food, check-ins, photos, session packs and a calendar, plus an
assistant.

This folder is the source. Two things are built from it:

| Build | Command | Output | Where it runs |
|---|---|---|---|
| Home-screen app | `npm run build` | `../coach/` | GitHub Pages, at `/coach/` next to the expense tracker. Data stays on the device (IndexedDB). No assistant. |
| Claude app | `npm run build:claude` | `dist-claude/` | Published as a Claude artifact. Data is saved to the coach's Claude account; the assistant works. |

## Working on it

```sh
npm install
npm run dev        # local preview
npm run typecheck
```

- `src/store/` — data model, storage (cloud inside Claude, IndexedDB elsewhere), actions.
- `src/screens/` — one file per screen or sheet.
- `src/ui/` — buttons, sheets, charts and line-art motifs.
- `src/ai/` — the assistant: prompts, parsing of its answers, and the call wrapper.
- `src/data/` — the exercise and food libraries and the sample clients.

Everything is stored in kilograms and centimetres and shown in the coach's units.
The design, wording, exercise list and food list are original to this app.
