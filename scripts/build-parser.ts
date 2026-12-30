/// <reference types="bun" />
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Papa's UMD entry point includes an optional URL downloader even for string
// inputs. Bundle only its synchronous tokenizer. Review this extraction and the
// resulting worker before changing the pin.
const reviewed = "10778b8bb3e20177c52febb99e18ec53fd97ce447f4716ca10e00bae18a98594";
const entry = createRequire(import.meta.url).resolve("papaparse");
const source = (await readFile(entry, "utf8")).replace(/\r\n/g, "\n");
const license = await readFile(join(dirname(entry), "LICENSE"), "utf8");
if (createHash("sha256").update(source).digest("hex") !== reviewed) {
  throw new Error("Unreviewed Papa Parse source. Check the parser-only build before shipping.");
}
const core = source.slice(source.indexOf("function escapeRegExp("), source.indexOf("function newWorker("));
const predicate = source.slice(source.indexOf("function isFunction("), source.lastIndexOf("return Papa;"));
const contents = `
const Papa = { BAD_DELIMITERS: ["\\r", "\\n", '"', "\\ufeff"] };
${core}
${predicate}
export default { Parser };
`;
const built = await Bun.build({
  entrypoints: [fileURLToPath(new URL("../src/workers/statement-parser.worker.ts", import.meta.url))],
  target: "browser",
  format: "iife",
  banner: `/*! Papa Parse 5.5.3 — synchronous tokenizer only\n${license}\n*/`,
  plugins: [{
    name: "papaparse-string-only",
    setup(builder) {
      builder.onLoad({ filter: /[\\/]papaparse[\\/]papaparse\.js$/ }, () => ({ contents, loader: "js" }));
    },
  }],
});

if (!built.success || built.outputs.length !== 1) throw new Error("Expected one self-contained statement worker.");
const code = await built.outputs[0]!.text();
if (/\b(?:XMLHttpRequest|fetch|WebSocket|EventSource|importScripts|sendBeacon|NetworkStreamer|import)\b/.test(code)
    || !code.includes("2015 Matthew Holt")) {
  throw new Error("Check the worker dependencies, offline guarantees and MIT notice.");
}
await Bun.write(new URL("../public/statement-parser.worker.js", import.meta.url), code);
