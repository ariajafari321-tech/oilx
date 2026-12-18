# Control room, one-screen redesign: plan

**Goal:** Replace the five-tab control room with one glance screen and a Details page.
**Spec:** `docs/superpowers/specs/2026-12-18-control-room-one-screen-design.md`
**Stack:** React 18, Tailwind 3, Recharts, lucide-react, motion, Vite single-file build.
**Execution:** inline, one section at a time, each looked at in a screenshot before the next.

## Global constraints
- `state.json` is read-only input; no Python changes.
- Colours stay role tokens in `src/index.css`, defined for light and dark.
- Every interactive element is reachable by keyboard; `prefers-reduced-motion` stops all motion.
- No paragraph under a chart; captions are one line.

## Files
- `src/index.css`, `tailwind.config.js`: new tokens and type.
- `src/lib.js`: `useView`, headline helpers (`weekChange`, `sinceClose`, `leanWords`).
- `src/scale.js` (new, pure): `equilibrium`, `whatIf`, `step`. Test: `src/scale.test.mjs` (`node --test`).
- `src/components/Today.jsx` (new): `TopBar`, `Alert`, `Numbers`, `Holding`.
- `src/components/Scale.jsx` (new): the balance.
- `src/components/Details.jsx` (new): grouped disclosure rows.
- `src/components/Shell.jsx`, `Charts.jsx`, `Panels.jsx`: `Panel` learns a bare mode; captions cut to a line.
- `src/App.jsx`: two views.

## Tasks
1. Tokens, type, top bar, warning line, four numbers. Check: screenshot at 1280 and 390.
2. Holding now and the WTI chart. Check: screenshot; opening the list works by keyboard.
3. `scale.js` with its test first (`equilibrium` of the live readings tilts toward the sign of
   the score; `whatIf` with nothing moved returns the score; moving a weight to +1 raises it;
   `step` settles to `equilibrium`), then `Scale.jsx`. Check: drag in a headless browser.
4. Details rows wrapping the existing panels. Check: each row opens; old hashes land right.
5. Phone width, dark theme, reduced motion, `npm run build`, `pytest`.

## Review focus
- State with no paper book, no signals or no price history: every tile shows a dash, nothing throws.
- Two signals at nearly the same reading: their weights must not hide each other.
- A phone 390px wide: four numbers fit two by two without clipping.
- Storage blocked (private window): theme switch still works for the visit.
- Published as an artifact: only plain `#name` hashes are used.
