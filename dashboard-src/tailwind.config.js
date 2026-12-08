/** @type {import('tailwindcss').Config} */
// Colours are roles, not hues: every one resolves to a CSS variable defined twice in
// src/index.css (night shift / day shift), so the whole page re-themes from one place.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        ground: v("ground"),     // the page
        surface: v("surface"),   // the one raised band, menus, tooltips
        sunk: v("sunk"),         // wells: the log, track backgrounds
        line: v("line"),         // rules and borders
        ink: v("ink"),           // primary text
        muted: v("muted"),       // secondary text
        faint: v("faint"),       // tertiary text, axis labels
        data: v("data"),         // the bot's own ink: its lines, its quotes
        attn: v("attn"),         // needs a look. Used for nothing else.
        up: v("up"),             // gains, bullish
        down: v("down"),         // losses, bearish
      },
      fontFamily: {
        sans: ['"Archivo Variable"', "system-ui", "-apple-system", '"Segoe UI"', "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Consolas", '"Liberation Mono"', "monospace"],
      },
      maxWidth: { page: "1240px" },
    },
  },
  plugins: [],
};
