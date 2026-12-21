// Malý soubor s otevřenými úkoly pro widget na ploše (widgetTasksText, widgetTasksFile z index.html). Spuštění: node tests/widget-ukoly.run.mjs
// Nepotřebuje prohlížeč ani PP_KEY – funkce se vyříznou z index.html a Google Disk je podvržený.
import { readFileSync } from "node:fs";
import { assert, eq, ADMIN } from "./helpers.mjs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const a = html.indexOf("const WT_NAME="), b = html.indexOf("\nlet sheetEnter=", a);
const tk = /const tkLines=.*;/.exec(html);
if (a < 0 || b < 0 || !tk) throw new Error("index.html: nenašel jsem widgetTasksFile nebo tkLines");

/* appka kolem: podvržený Disk (files, calls), úložiště a přihlášení */
function app({ owner = ADMIN, token = "tok" } = {}) {
  const S = { docs: {}, files: [], calls: [], ls: {} };
  const gfetch = async (u, o = {}) => {
    const m = o.method || "GET"; if (m !== "GET") S.calls.push(m);
    if (m === "GET") return { json: async () => ({ files: S.files.slice() }) };
    if (m === "PATCH") S.files[0].body = o.body;
    else { const p = o.body.split("\r\n\r\n"); S.files.push({ id: "n" + S.calls.length, meta: JSON.parse(p[1].split("\r\n--")[0]), body: p[2].split("\r\n--")[0] }); }
    return { json: async () => ({ id: "n" }) };
  };
  const f = new Function("gfetch", "GAuth", "LStore", "isAdminUser", "lsGet", "lsSet", "newId", "navigator", "DEMO", tk[0] + html.slice(a, b) + ";return{widgetTasksText,widgetTasksFile}");
  Object.assign(S, f(gfetch, { token: () => token }, { docs: () => S.docs }, () => owner === ADMIN, k => S.ls[k], (k, v) => { S.ls[k] = v; }, () => "x", { onLine: true }, false));
  return S;
}
const T = (o, u) => ({ text: "", client: "", due: "", done: "", createdAt: "2026-12-01T08:00:00.000Z", _u: u, ...o });
const store = {
  "settings/main": { _u: 1 }, "leads/x": { name: "Lead", _u: 99999 },
  "mytasks/a": T({ text: "Poslat modelaci", client: "Jan Novák", due: "2099-01-05", dueTime: "15:00" }, 1000),
  "mytasks/b": T({ text: "• Zavolat | znovu\n• Domluvit schůzku", client: "Eva Malá", due: "2099-01-05", dueTime: "09:00" }, 2000),
  "mytasks/c": T({ text: "Bez termínu" }, 3000),
  "mytasks/d": T({ text: "Hotový", due: "2099-01-01", done: "2026-12-02" }, 4000),
  "mytasks/e": T({ text: "Skrytý", due: "2099-01-01", hidden: true }, 5000),
  "mytasks/f": { _del: true, _u: 6000 },
};
const WANT = ["ukoly v1 | 1970-01-01T00:00:06.000Z | 3",
  "2099-01-05 | 09:00 | Eva Malá | Zavolat / znovu · Domluvit schůzku",
  "2099-01-05 | 15:00 | Jan Novák | Poslat modelaci",
  " |  |  | Bez termínu"].join("\n");

const tests = {
  "text: jen otevřené úkoly, seřazené, 1 řádek = 1 úkol": async () => eq(app().widgetTasksText(store), WANT, "text"),
  "text: prázdná appka": async () => eq(app().widgetTasksText({}), "ukoly v1 | 1970-01-01T00:00:00.000Z | 0", "text"),
  "zápis: založí, beze změny nic, po změně přepíše, smazaný založí znovu": async () => {
    const S = app(), run = async d => { S.docs = d; await S.widgetTasksFile(); };
    await run(store); eq(S.calls, ["POST"], "1. zápis"); eq(S.files[0].body, WANT, "obsah"); eq(S.files[0].meta.mimeType, "text/plain", "typ");
    await run(store); eq(S.calls, ["POST"], "beze změny");
    await run({ ...store, "mytasks/a": { ...store["mytasks/a"], done: "2026-12-21", _u: 9000 } });
    eq(S.calls, ["POST", "PATCH"], "po změně"); assert(!S.files[0].body.includes("Jan Novák"), "hotový úkol zmizel");
    S.files.length = 0; await run(store); eq(S.calls, ["POST", "PATCH", "POST"], "smazaný soubor");
  },
  "jen admin a jen přihlášený": async () => {
    for (const o of [{ owner: "kolega@example.com" }, { token: "" }]) { const S = app(o); S.docs = store; await S.widgetTasksFile(); eq(S.calls, [], "zápisy"); }
  },
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log("✓ " + name); } catch (e) { bad++; console.log("✗ " + name + "\n    " + e.message); }
}
process.exit(bad ? 1 : 0);
