import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LANGS, DICT, EXTRA } from "../public/i18n.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");

const keys = new Set();
for (const attr of ["data-i18n", "data-i18n-html", "data-i18n-placeholder", "data-i18n-title", "data-i18n-aria"]) {
  const re = new RegExp(`${attr}="([^"]+)"`, "g");
  for (const match of html.matchAll(re)) keys.add(match[1]);
}

const languages = LANGS.filter((l) => l.id !== "zh");
let missing = 0;

for (const lang of languages) {
  const dict = { ...(DICT[lang.id] || {}), ...(EXTRA[lang.id] || {}) };
  for (const key of keys) {
    if (!dict[key]) {
      missing += 1;
      console.log(`✗ ${lang.id} missing: ${key}`);
    }
  }
}

if (missing) {
  console.log(`\n${missing} missing translation(s)`);
  process.exit(1);
}

console.log(`✓ all ${keys.size} UI keys translated across ${languages.length} non-Chinese languages`);

const empty = [];
for (const lang of languages) {
  const dict = { ...(DICT[lang.id] || {}), ...(EXTRA[lang.id] || {}) };
  for (const [key, value] of Object.entries(dict)) {
    if (!String(value).trim()) empty.push(`${lang.id}: ${key}`);
  }
}
if (empty.length) {
  console.log("empty translations:", empty.slice(0, 10));
  process.exit(1);
}
console.log("✓ no empty translations");
