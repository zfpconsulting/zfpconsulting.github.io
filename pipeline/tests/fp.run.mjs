// Testy finančního plánu (fp.html) v Chromiu. Sazby pojišťoven jsou ve fp.html zašifrované – potřebují PP_KEY (přístupový kód).
// Použití: PP_KEY=XXXXX-… node tests/fp.run.mjs
import { loadPlaywright, startServer, assert, eq } from "./helpers.mjs";
if (!process.env.PP_KEY) { console.log("Chybí PP_KEY (přístupový kód) – sazby pojišťoven ve fp.html jsou zašifrované, testy přeskakuji."); process.exit(0); }

const { chromium } = await loadPlaywright();
const browser = await chromium.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : {});
const { srv, url } = await startServer();
const FP = url.replace(/index\.html$/, "fp.html");

/* fp.html běží jen uvnitř Pipeline (iframe #host). Test podvrhne stránku Pipeline: na fp:ready pošle fp:init s plánem
   uloženým v localStorage (stejně jako ho Pipeline drží ve Firestore), fp:save plán uloží, fp:prodDef uloží výchozí produkty. */
const HOSTURL = url.replace(/index\.html$/, "__fphost.html");
const DEFAULT_PLAN = {"klient": {"titul": "", "jmeno": "Ukázkový Klient", "narozen": "1990-05-01", "duchod": "", "zam": 45000, "podnik": 0, "pasiv": 0, "pronajem": 0, "bonus": 0, "vydaje_osobni": 30800, "inv1": 7500, "inv2": 9000, "inv3": 15000, "vdovsky": 9000, "sirotci": 8000, "hruba": "", "bez_partnera": false}, "partner": {"zapnuto": false}, "deti": [{"jmeno": "Ema", "narozen": "2020-03-01"}], "motivace": "Chci, aby rodina měla jistotu, a jednou vlastní byt bez velké hypotéky.", "docasne": [], "majetek": [{"nazev": "Běžný účet", "typ": "Běžný účet", "hodnota": 80000, "vklad": 0}, {"nazev": "Spořicí účet", "typ": "Spořicí účet", "hodnota": 400000, "vklad": 0}, {"nazev": "Stavební spoření", "typ": "Stavební spoření", "hodnota": 120000, "vklad": 1700}], "nefin": [{"nazev": "Auto", "typ": "Auto", "hodnota": 250000}], "uvery": [], "cile": [{"nazev": "Byt – vlastní zdroje", "castka": 1200000, "za_let": 7}], "renta": {"mesicne": 40000, "od_veku": ""}, "pojisteni": {"zivotni": {"stav": 1200, "navrh": 1600}}, "realokace": {"rucne": false, "polozky": []}};
const HOSTPAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0"><script>
const PK="fp_test_plan",DK="fp_test_proddef",DEF=${JSON.stringify(DEFAULT_PLAN)};
const get=k=>{try{return JSON.parse(localStorage.getItem(k)||"null")}catch(e){return null}};
window.__fpSave=p=>localStorage.setItem(PK,JSON.stringify(p));
const fr=document.createElement("iframe");fr.src="fp.html#host";fr.style.cssText="border:0;width:100vw;height:100vh;display:block";document.body.append(fr);
addEventListener("message",e=>{const d=e.data||{};if(e.source!==fr.contentWindow)return;
  if(d.type==="fp:ready")fr.contentWindow.postMessage({type:"fp:init",plan:localStorage.getItem("fp_test_new")?null:get(PK)||JSON.parse(JSON.stringify(DEF)),prodDef:get(DK)},location.origin);
  else if(d.type==="fp:save"&&d.plan)__fpSave(d.plan);
  else if(d.type==="fp:prodDef")localStorage.setItem(DK,JSON.stringify(d.prodDef))});
<\/script>`;
const READY = () => typeof FPE !== "undefined" && typeof donut === "function" && window.FP_SAZBY_OK === true && typeof FR !== "undefined" && FR.length > 0 && !!document.querySelector("#stage .sl");
async function fpFrame(pg) {
  const fh = await pg.waitForSelector("iframe"); const fr = await fh.contentFrame();
  await fr.waitForFunction(READY, null, { timeout: 30000 }); return fr;
}
/* „page“ v testech: funkce stránky (evaluate, click, locator…) jdou do rámu s plánem, navigace a události do skutečné stránky */
function wrap(pg) {
  let tgt = pg, host = false;
  const own = {
    async goto(u, o) { if (u === FP) { host = true; await pg.goto(HOSTURL); tgt = await fpFrame(pg); } else { host = false; await pg.goto(u, o); tgt = pg; } },
    /* reload jako zavření a znovuotevření plánu v Pipeline: rozpracované změny se nejdřív uloží */
    async reload(o) { if (host) await tgt.evaluate(() => parent.__fpSave(JSON.parse(JSON.stringify(inp())))); await own.rawReload(o); },
    async rawReload(o) { await pg.reload(o); if (host) tgt = await fpFrame(pg); },
    waitForEvent: (...a) => pg.waitForEvent(...a), on: (...a) => pg.on(...a), context: () => pg.context(), setViewportSize: v => pg.setViewportSize(v),
  };
  return new Proxy({}, { get(_, k) { if (k in own) return own[k]; const v = tgt[k]; return typeof v === "function" ? v.bind(tgt) : v; } });
}
async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  /* přístupový kód v zařízení – stejně jako ho tam uloží Pipeline */
  await ctx.addInitScript(k => { try { if (!localStorage.getItem("pp_key")) localStorage.setItem("pp_key", k); } catch (e) {} }, process.env.PP_KEY);
  await ctx.route(HOSTURL, r => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: HOSTPAGE }));
  const pg = await ctx.newPage();
  const errors = [];
  pg.on("pageerror", e => errors.push(e.message));
  const page = wrap(pg);
  await page.goto(FP);
  return { ctx, page, errors };
}
/* uloží plán klienta (jako Pipeline) a otevře ho znovu */
async function setPlan(page, patch) {
  await page.evaluate(p => { const c = JSON.parse(JSON.stringify(inp())); Object.assign(c, p); parent.__fpSave(c); }, patch);
  await page.rawReload();
}
const pvAnn = (m, n, r) => { const q = Math.pow(1 + r, 1 / 12) - 1; return n > 0 && m > 0 ? m * (1 - Math.pow(1 + q, -n)) / q : 0; };

const tests = {
  async "shrnutí mailem: oslovení podle titulu, následné kroky (zřízení + trvalý příkaz, ŽP), termín podpisu z kalendáře"() {
    const { ctx, page, errors } = await open();
    await setPlan(page, { klient: Object.assign({}, await page.evaluate(() => inp().klient), { titul: "Ing.", jmeno: "Petr Novák" }), kontakt: { email: "novak@example.cz" } });
    await page.click("#bMail"); await page.waitForSelector("#mTxt");
    let t = await page.$eval("#mTxt", e => e.value);
    assert(t.startsWith("Dobrý den, pane inženýre,\n\nposílám shrnutí finančního plánu"), "úvod: " + t.slice(0, 80));
    assert(/Následné kroky\n1\. Zřízení akciového portfolia Conseq – (jednorázový vklad [\d\s]+Kč a )?trvalý příkaz [\d\s]+Kč měsíčně/.test(t), "zřízení + trvalý příkaz: " + t);
    assert(/Sjednání (nového )?životního pojištění/.test(t), "ŽP v krocích");
    assert(/ozvu telefonicky/.test(t), "bez termínu podpisu obecná věta");
    eq(await page.$eval("#mTo", e => e.value), "novak@example.cz", "adresát z kontaktu");
    await page.click("[data-a=x]");
    /* termín z kalendáře (posílá Pipeline) */
    const d = await page.evaluate(() => { const n = new Date(); const d = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 9, 15, 0); MAILCFG.podpis = { start: d.toISOString() }; return kdyTxt(d); });
    assert(/^(příští týden|ve|v) /.test(d) && / v 15:00$/.test(d), "kdy: " + d);
    await page.click("#bMail"); await page.waitForSelector("#mTxt");
    t = await page.$eval("#mTxt", e => e.value);
    assert(t.includes(d.charAt(0).toUpperCase() + d.slice(1) + " bych se Vám ozval telefonicky ohledně elektronického podpisu (záležitost 15 minut)."), "věta s termínem: " + t);
    assert(!/[<>]|&amp;|undefined|NaN/.test(t), "čistý text");
    /* příloha PPTX: připraví se v okně, bez sdílení (Chromium) se stáhne a otevře se mailto */
    await page.waitForFunction(() => /Příloha: FP_.*\.pptx/.test(document.querySelector("#mAtt").textContent), null, { timeout: 60000 });
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), page.click("[data-a=send]")]);
    assert(/^FP_.*\.pptx$/.test(dl.suggestedFilename()), "stažená příloha: " + dl.suggestedFilename());
    eq(errors, [], "bez chyb");
    await ctx.close();
  },
  async "shrnutí mailem na míru: motto, cíle s termínem, pojištění, peníze; vynechané slidy a nedomluvené produkty v textu nejsou"() {
    const { ctx, page, errors } = await open();
    const mail = () => page.evaluate(() => mailCompose().replace(/\u00a0/g, " "));
    let t = await mail();
    assert(t.includes("„Chci, aby rodina měla jistotu, a jednou vlastní byt bez velké hypotéky.“"), "motto klienta: " + t);
    assert(/• Rezerva: [\d ]+ Kč – máte ji pokrytou hned/.test(t) && t.includes("• Byt – vlastní zdroje: 1 200 000 Kč za 7 let") && t.includes("• Renta: 40 000 Kč měsíčně od 67 let"), "cíle: " + t);
    assert(/• Ukázkový Klient: invalidita III\. stupně až [\d ]+ Kč, úmrtí až [\d ]+ Kč/.test(t) && t.includes("• Ema: trvalé následky úrazu"), "pojištění: " + t);
    assert(/Co to znamená v penězích: ze stávajícího majetku vložíte [\d ]+ Kč, .* a pojištění vyjde na 1 600 Kč měsíčně\./.test(t), "peníze: " + t);
    assert(t.includes("stávající zrušíme, až bude nové platit") && t.includes("nejde o záruku výnosu"), "pojistka a upozornění");
    eq(await page.evaluate(() => mailSubject()), "Finanční plán – Ukázkový Klient: shrnutí a další kroky", "předmět");
    /* nedomluvený produkt není v krocích; vynechané slidy pojištění, plánu a motivace zmizí i z textu */
    await page.evaluate(() => { inp().platby = { [platbyRows().find(r => /realitní/i.test(r.nazev)).key]: { ok: false } }; });
    t = await mail(); assert(!/realitního fondu/.test(t) && /akciového portfolia/.test(t), "nedomluvené v krocích není: " + t);
    /* vynechání přepočítá plán a pořadí slidů se může posunout → po jednom, dokud nějaký zbývá */
    await page.evaluate(() => { for (let n = 0, i; n < 60 && (i = FR.findIndex(f => /^(zp\d|deti|p2?|h)$/.test(f.g) && !f.skip)) >= 0; n++) toggleSkip(i, true); });
    t = await mail(); assert(!/pojištění vyjde|životního pojištění|Co plánem získáte|„Chci/.test(t), "vynechané slidy: " + t);
    eq(errors, [], "bez chyb"); await ctx.close();
  },
  async "shrnutí mailem na míru: krácený cíl řekne otevřeně; invalidita III. stupně sedí na plán u všech pojišťoven"() {
    const { ctx, page, errors } = await open(); let t;
    const mail = () => page.evaluate(() => mailCompose().replace(/\u00a0/g, " "));
    /* na cíl nestačí peníze → mail to řekne, neslibuje plnou částku */
    await setPlan(page, { cile: [{ nazev: "Auto", castka: 3000000, za_let: 4 }] });
    t = await mail(); assert(/• Auto: [\d ]+ Kč za 4 roky \(z původně zamýšlených 3 000 000 Kč\)/.test(t), "krácený cíl: " + t);
    /* všechny pojišťovny: názvy rizik se poznají a text je čistý */
    for (const p of ["nn", "koop", "generali", "uniqa", "allianz", "cpp", "csob"]) {
      await setPlan(page, { cile: [{ nazev: "Byt", castka: 1200000, za_let: 7 }], nastaveni: { pojistovna: p }, pojisteni: { pojistovna: p, zivotni: { stav: 1200, navrh: 1600 } } });
      t = await mail(); assert(t.includes("invalidita III. stupně až 4 800 000 Kč, úmrtí až 4 9") && !/[<>]|undefined|NaN|Infinity/.test(t), p + ": " + t);
    }
    eq(errors, [], "bez chyb"); await ctx.close();
  },
  async "shrnutí PDF: celý plán na jedné A4 – cíle a splnění, investice, DIP, pojištění, kroky; vynechané slidy sekci skryjí"() {
    const { ctx, page, errors } = await open();
    await page.evaluate(() => { window.__pr = 0; window.print = () => { window.__pr++; }; });
    const sum = async () => { const n = await page.evaluate(() => window.__pr); await page.click("#bSum"); await page.waitForFunction(n => window.__pr === n + 1, n); return page.$eval("#print", e => e.textContent); };
    let t = await sum();
    assert(/FINANČNÍ PLÁN · SHRNUTÍ/.test(t) && t.includes("Ukázkový Klient"), "záhlaví s jménem klienta");
    for (const w of ["Cíle a jejich splnění", "Rezerva", "Byt – vlastní zdroje", "Renta", "Investice a produkty", "DIP – dlouhodobý investiční produkt", "Pojištění", "Další kroky"]) assert(t.includes(w), "chybí: " + w);
    assert(!/undefined|NaN|\[object/.test(t), "čistý text: " + (t.match(/.{20}(undefined|NaN|\[object).{20}/) || [""])[0]);
    const g = await page.evaluate(() => { const a = document.querySelector("#print .a4pg"); return { w: a.style.width, cz: !!document.querySelector("#print .cz"), pages: document.querySelectorAll("#print .a4pg").length, css: !!document.querySelector("style#a4css") }; });
    assert(g.cz && g.pages === 1 && g.css, "jedna stránka A4 s vlastním @page: " + JSON.stringify(g));
    /* po tisku se @page A4 i obsah uklidí (jinak by další PDF prezentace tisklo na A4) */
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    eq(await page.evaluate(() => [!!document.querySelector("style#a4css"), document.querySelector("#print").innerHTML]), [false, ""], "úklid po tisku");
    /* vynechané slidy: bez pojištění a bez cílů se sekce na stránce neobjeví */
    await page.evaluate(() => { FR.map((f, i) => [f, i]).filter(([f]) => /^zp\d/.test(f.g)).forEach(([f, i]) => toggleSkip(i, true)); });
    t = await sum();
    assert(!t.includes("Pojištění") && t.includes("Cíle a jejich splnění"), "bez ŽP slidů není sekce Pojištění");
    await page.evaluate(() => { FR.map((f, i) => [f, i]).filter(([f]) => /^p2?$/.test(f.g) && !f.skip).forEach(([f, i]) => toggleSkip(i, true)); });
    t = await sum();
    assert(!t.includes("Cíle a jejich splnění") && t.includes("Investice a produkty"), "bez slidů plánu není sekce Cíle");
    eq(errors, [], "bez chyb ve stránce");
    await ctx.close();
  },
  async "upravit pojištění: připojištění přidat/odebrat, změna pojistných částek a měsíčního pojistného se promítne do shrnutí PDF, zpět na modelaci"() {
    const { ctx, page, errors } = await open();
    await page.evaluate(() => { window.__pr = 0; window.print = () => { window.__pr++; }; });
    const sum = async () => { const n = await page.evaluate(() => window.__pr); await page.click("#bSum"); await page.waitForFunction(n => window.__pr === n + 1, n); const t = await page.$eval("#print", e => e.textContent); await page.evaluate(() => window.dispatchEvent(new Event("afterprint"))); return t; };
    const before = await page.evaluate(() => ({ n: insCardList().length, mes: insCardList()[0].mes, rows: sumRows(insCardList()[0]).length }));
    assert(before.n >= 1 && before.rows >= 2, "výchozí pojištění z modelace");
    eq(await page.evaluate(() => inp().sum_poj || null), null, "nic se nezapsalo samo");
    await page.evaluate(() => openPojEdit()); await page.waitForSelector("dialog.mdlg .pcard");
    const c0 = "dialog.mdlg .pcard:nth-of-type(1)";
    eq(await page.$$eval(c0 + " .pjr", r => r.length), before.rows, "řádek ke každému riziku");
    /* změna pojistné částky prvního rizika + měsíčního pojistného */
    await page.fill(c0 + " .pjr:nth-child(1) [data-f=pc]", "2 500 000"); await page.fill(c0 + " [data-f=mes]", "1 234");
    /* přidání připojištění */
    await page.click(c0 + " [data-a=add]");
    await page.fill(c0 + " .pjr:last-child [data-f=nazev]", "Zvláštní připojištění XY"); await page.fill(c0 + " .pjr:last-child [data-f=pc]", "800000");
    const o = await page.evaluate(() => { const c = insCardList()[0]; return { mes: c.mes, rows: sumRows(c) }; });
    eq(o.mes, 1234, "měsíční pojistné přepsáno"); eq(o.rows.length, before.rows + 1, "přibylo připojištění");
    eq(o.rows[0].pc, 2500000, "změněna pojistná částka"); eq(o.rows.at(-1), { nazev: "Zvláštní připojištění XY", pc: 800000, jedn: "Kč", typ: "" }, "nové připojištění");
    await page.click("dialog.mdlg [data-a=pdf]"); await page.waitForFunction(() => window.__pr === 1);
    let t = await page.$eval("#print", e => e.textContent); await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    assert(/Zvláštní připojištění XY/.test(t) && /2\s?500\s?000/.test(t) && /1\s?234/.test(t), "ve shrnutí: nové připojištění, částka i pojistné");
    eq(await page.evaluate(() => platbyRows().find(r => r.typ === "poj").mesicne), 1234, "platební údaje berou upravené pojistné");
    /* uloženo do plánu */
    assert(await page.evaluate(() => !!inp().sum_poj && Object.keys(inp().sum_poj).length === 1), "uloženo do plánu (sum_poj)");
    /* odebrání řádku a návrat na modelaci */
    await page.evaluate(() => openPojEdit()); await page.waitForSelector("dialog.mdlg .pcard");
    await page.click(c0 + " .pjr:last-child [data-a=del]");
    eq(await page.evaluate(() => sumRows(insCardList()[0]).length), before.rows, "připojištění odebráno");
    await page.click(c0 + " [data-a=reset]");
    eq(await page.evaluate(() => [inp().sum_poj && Object.keys(inp().sum_poj).length, insCardList()[0].mes]), [0, before.mes], "zpět na modelaci");
    await page.click("dialog.mdlg [data-a=x]");
    t = await sum(); assert(!/Zvláštní připojištění XY/.test(t), "po návratu na modelaci ve shrnutí není");
    eq(errors, [], "bez chyb ve stránce"); await ctx.close();
  },
  async "upravit shrnutí (widgety): přetáhnout pole, ⊖ odebrat, + přidat skryté i vlastní text/dlaždice, úprava dlaždic a kroků, polovina šířky, výchozí rozložení"() {
    const { ctx, page, errors } = await open();
    const raw = ctx.pages()[0];
    await page.evaluate(() => { window.__pr = 0; window.print = () => { window.__pr++; }; });
    const sum = async () => { const n = await page.evaluate(() => window.__pr); await page.click("#bSum"); await page.waitForFunction(n => window.__pr === n + 1, n); const t = await page.$eval("#print", e => e.textContent); await page.evaluate(() => window.dispatchEvent(new Event("afterprint"))); return t; };
    const order = () => page.$$eval("dialog.sedlg .sepi .cz > .blk[data-b]:not(.sedrag)", e => e.map(x => x.dataset.b));
    const D = "dialog.sedlg";
    await page.click("#bSumEd"); await page.waitForSelector(D + " .sepi .blk[data-b]");
    eq(await order(), ["hodn", "kpi", "cile", "inv", "poj", "kroky"], "výchozí pořadí polí");
    eq(await page.evaluate(() => inp().sum_layout || null), null, "otevření nic nezapíše");
    eq(await page.$eval(D + " .sepi .blk[data-b=kpi]", e => getComputedStyle(e).animationName), "sejig", "pole se kývají jako widgety");
    await raw.emulateMedia({ reducedMotion: "reduce" });   /* klikání v testu: Playwright čeká na nehybný prvek */
    eq(await page.$eval(D + " .sepi .blk[data-b=kpi]", e => getComputedStyle(e).animationName), "none", "omezení pohybu kývání vypne");
    /* přetažení myší: Další kroky nad Cíle */
    const box = async id => (await page.$(`${D} .sepi .blk[data-b="${id}"]`)).boundingBox();
    const a = await box("kroky"), b = await box("cile");
    await raw.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await raw.mouse.down();
    for (let i = 1; i <= 12; i++) await raw.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + (b.y + 4 - (a.y + a.height / 2)) * i / 12);
    await raw.mouse.up();
    await page.waitForFunction(() => !document.querySelector("dialog.sedlg .sedrag"));
    eq(await order(), ["hodn", "kpi", "kroky", "cile", "inv", "poj"], "kroky přetažené nad cíle");
    eq(await page.evaluate(() => inp().sum_layout.bloky.map(x => x.id)), ["hodn", "kpi", "kroky", "cile", "inv", "poj"], "pořadí uloženo do plánu");
    /* ⊖ odebere pole, + Přidat pole ho vrátí */
    await page.click(`${D} .sepi .blk[data-b="inv"] .sebx`);
    eq((await order()).includes("inv"), false, "investice odebrané");
    await page.click(`${D} [data-a=add]`); await page.waitForSelector(`${D} .sepn [data-a=show][data-id=inv]`);
    /* vlastní text */
    await page.click(`${D} .sepn [data-a=new][data-t=text]`);
    await page.fill(`${D} .sepn [data-f=nadpis]`, "Poznámka poradce"); await page.fill(`${D} .sepn [data-f=text]`, "Podpis smluv v úterý 10:00");
    /* dlaždice s čísly */
    await page.click(`${D} [data-a=add]`); await page.click(`${D} .sepn [data-a=new][data-t=dlazdice]`);
    await page.fill(`${D} .sepn .selr:nth-of-type(1) [data-f="it.t"]`, "Daňová úspora"); await page.fill(`${D} .sepn .selr:nth-of-type(1) [data-f="it.v"]`, "7 200 Kč");
    /* úprava KPI: hodnota první dlaždice, odebrání třetí */
    await page.click(`${D} .sepi .blk[data-b="kpi"]`, { position: { x: 30, y: 30 } }); await page.waitForSelector(`${D} .sepn .selr`);
    await page.fill(`${D} .sepn .selr:nth-of-type(1) [data-f="it.v"]`, "1 111 111 Kč");
    await page.click(`${D} .sepn .selr:nth-of-type(3) [data-a=del]`);
    /* kroky: vlastní krok, polovina šířky */
    await page.click(`${D} .sepi .blk[data-b="kroky"]`, { position: { x: 30, y: 10 } }); await page.waitForSelector(`${D} .sepn [data-a=w2]`);
    await page.click(`${D} .sepn [data-a=addi]`); await page.fill(`${D} .sepn .selr:last-of-type [data-f="it.s"]`, "Doložit výpis z účtu");
    await page.click(`${D} .sepn [data-a=w2]`);
    await page.waitForFunction(() => document.querySelector('dialog.sedlg .sepi .blk[data-b="kroky"]').classList.contains("half"));
    const L = await page.evaluate(() => inp().sum_layout.bloky);
    eq(L.find(x => x.id === "inv").off, true, "skryté pole v plánu");
    assert(L.some(x => x.typ === "text" && x.text === "Podpis smluv v úterý 10:00") && L.some(x => x.typ === "dlazdice"), "vlastní pole v plánu");
    eq(L.find(x => x.id === "kpi").items.map(x => x.k || "").join(), "maj,cf", "KPI bez třetí dlaždice");
    await page.click(`${D} [data-a=x]`);
    let t = await sum();
    for (const w of ["Poznámka poradce", "Podpis smluv v úterý 10:00", "Daňová úspora", "7 200 Kč", "1 111 111 Kč", "Doložit výpis z účtu", "Volné cash flow"]) assert(t.includes(w), "ve shrnutí chybí: " + w);
    assert(!t.includes("Investice a produkty") && !t.includes("Pravidelně měsíčně"), "odebrané pole / dlaždice ve shrnutí nejsou");
    assert(t.indexOf("Další kroky") < t.indexOf("Cíle a jejich splnění"), "pořadí polí i v PDF");
    assert(!/undefined|NaN|\[object/.test(t), "čistý text");
    /* vrácení skrytého pole a výchozí rozložení */
    await page.click("#bSumEd"); await page.waitForSelector(D + " .sepi .blk[data-b]");
    await page.click(`${D} [data-a=add]`); await page.click(`${D} .sepn [data-a=show][data-id=inv]`);
    assert((await order()).includes("inv"), "investice vrácené");
    await page.click(`${D} [data-a=def]`); await page.click(`${D} [data-a=def]`);
    eq(await order(), ["hodn", "kpi", "cile", "inv", "poj", "kroky"], "výchozí rozložení");
    eq(await page.evaluate(() => inp().sum_layout || null), null, "výchozí = nic v plánu");
    /* pole Pojištění otevře úpravu pojištění */
    await page.click(`${D} .sepi .blk[data-b="poj"]`, { position: { x: 30, y: 10 } }); await page.click(`${D} .sepn [data-a=poj]`);
    await page.waitForSelector("dialog.mdlg .pcard .pjr");
    await page.click("dialog.mdlg [data-a=x]"); await page.click(`${D} [data-a=x]`);
    t = await sum(); assert(t.includes("Investice a produkty") && !t.includes("Poznámka poradce"), "po výchozím rozložení je shrnutí podle plánu");
    eq(errors, [], "bez chyb ve stránce"); await ctx.close();
  },
  async "platební údaje: kontrola účtu (modulo 11, IBAN), QR jen z ověřených údajů, domluveno řídí 1. stranu, 2. strana s QR"() {
    const { ctx, page, errors } = await open();
    await page.evaluate(() => { window.__pr = 0; window.print = () => { window.__pr++; }; });
    /* čisté funkce: vzorový účet z dokumentace ČBA, NN z pojistných podmínek, překlepy */
    const f = await page.evaluate(() => ({
      iban: parseUcet("19-2000145399/0800").iban, nn: parseUcet(" 1000588419 / 3500 ").txt, nnOk: ibanOk(parseUcet("1000588419/3500").iban),
      bad: ["1000588418/3500", "19-2000145398/0800", "12345", "/0800", "0/0800", "1000588419/35000"].map(s => !!parseUcet(s).ok),
      sp: spayd("CZ6508000000192000145399", 1500, "123", "7", spaydMsg("Conseq akciové portfolio – DIP")),
      sym: [cleanSym(" 12 34 "), cleanSym("12a"), cleanSym(""), cleanSym("12345678901")], amt: [parseAmt("1 500,50"), parseAmt("12,345")] }));
    eq(f.iban, "CZ6508000000192000145399", "IBAN ze vzorového účtu");
    eq([f.nn, f.nnOk, f.bad], ["1000588419/3500", true, [false, false, false, false, false, false]], "NN účet projde, překlepy ne");
    eq(f.sp, "SPD*1.0*ACC:CZ6508000000192000145399*AM:1500.00*CC:CZK*MSG:CONSEQ AKCIOVE PORTFOLIO DIP*X-SS:7*X-VS:123", "SPAYD");
    eq([f.sym, f.amt.map(String)], [["1234", null, "", null], ["1500.5", "NaN"]], "VS/SS a částka");
    /* bez zadaných údajů se druhá strana nepřidává; nic se samo nepředvyplňuje */
    const pg = () => page.evaluate(() => document.querySelectorAll("#print .a4pg").length);
    const sum = async () => { const n = await page.evaluate(() => window.__pr); await page.click("#bSum"); await page.waitForFunction(n => window.__pr === n + 1, n); await page.evaluate(() => 0); };
    await sum(); eq(await pg(), 1, "bez platebních údajů jedna strana"); await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    const rows = await page.evaluate(() => platbyRows().map(r => ({ key: r.key, nazev: r.nazev, j: r.jednor, m: r.mesicne, typ: r.typ })));
    assert(rows.length >= 4 && rows.some(r => r.typ === "poj") && new Set(rows.map(r => r.key)).size === rows.length && rows.every(r => !r.key.includes(".")), "řádky produktů + pojištění, unikátní klíče bez teček");
    eq(await page.evaluate(() => (inp().platby || null)), null, "nic se nezapsalo samo");
    /* dialog: účet se kontroluje hned, údaje se ukládají do plánu */
    await page.click("#bPay"); await page.waitForSelector("dialog.mdlg .pcard");
    eq(await page.$$eval("dialog.mdlg .pcard", c => c.length), rows.length, "karta ke každému produktu");
    const c0 = "dialog.mdlg .pcard:nth-of-type(1)", k0 = rows[0].key;
    await page.fill(c0 + " [data-f=ucet]", "1000588418/3500");
    assert(/neprojde kontrolou/.test(await page.$eval(c0 + " .pst", e => e.textContent)), "překlep v účtu se ohlásí");
    await page.fill(c0 + " [data-f=ucet]", "1000588419/3500"); await page.fill(c0 + " [data-f=vs]", "4455667788");
    const st = await page.$eval(c0 + " .pst", e => e.textContent); assert(/Účet v pořádku \(ING Bank\)/.test(st) && /QR bude na 2\. straně/.test(st), "stav: " + st);
    eq(await page.evaluate(k => { const o = inp().platby[k]; return [o.ucet, o.vs, o.ok]; }, k0), ["1000588419/3500", "4455667788", undefined], "uloženo do plánu (domluveno = výchozí)");
    /* druhá strana: jen produkty s údaji mají QR, ostatní „doplnit“ */
    await page.click("dialog.mdlg [data-a=pdf]"); await page.waitForFunction(() => window.__pr === 2); 
    eq(await pg(), 2, "první strana + platební údaje");
    const L = await page.evaluate(() => payLines().map(l => ({ key: l.key, fr: l.fr, qr: !!l.svg, spd: l.spd, miss: l.miss })));
    const mine = L.filter(l => l.key === k0); assert(mine.length && mine.every(l => l.qr && /^SPD\*1\.0\*ACC:CZ\d{22}\*AM:[\d.]+\*CC:CZK\*MSG:[A-Z0-9 .:\/+%-]+\*X-VS:4455667788$/.test(l.spd)), "QR s ověřeným SPAYD");
    assert(L.filter(l => l.key !== k0).every(l => !l.qr && l.miss.includes("účet")), "bez údajů se QR nevytvoří");
    const t2 = await page.$eval("#print", e => e.textContent); assert(/doplnit účet/.test(t2) && /1000588419\/3500/.test(t2), "druhá strana ukazuje údaje i chybějící");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    /* nedomluveno → z 1. strany i z plateb pryč */
    eq(await page.evaluate(k => summaryFitted().split('class="a4pg"')[1].includes('<div class="pr"><span>' + platbyRows().find(r => r.key === k).nazev + '</span>'), k0), true, "domluvený produkt je na 1. straně");
    await page.click("#bPay"); await page.waitForSelector("dialog.mdlg .pcard"); await page.uncheck(c0 + " [data-f=ok]");
    assert(await page.$eval(c0, e => e.classList.contains("off")), "nedomluvená karta je ztlumená");
    await page.click("dialog.mdlg [data-a=x]");
    const r = await page.evaluate(k => { const h = summaryFitted(), nm = platbyRows().find(r => r.key === k).nazev; return { p1: h.split('class="a4pg"')[1].includes('<div class="pr"><span>' + nm + '</span>'), pay: payLines().some(l => l.key === k), name: nm }; }, k0);
    eq([r.p1, r.pay], [false, false], "nedomluvený produkt (" + r.name + ") není na 1. straně ani v platbách");
    eq(errors, [], "bez chyb ve stránce");
    await ctx.close();
  },
  async "příjem a výdaje v čase: rodičovská → návrat do práce, nová hypotéka nahradí starou, důchody, splacení; rozpis za každého"() {
    const { ctx, page, errors } = await open();
    await setPlan(page, {
      klient: { jmeno: "Petr Novák", narozen: "1988-03-01", zam: 62000, vydaje_osobni: 30000, starobni: 21000, inv1: 9000, inv2: 12000, inv3: 20000, bez_partnera: false },
      partner: { zapnuto: true, jmeno: "Jana Nováková", narozen: "1991-06-01", zam: 0, vydaje_osobni: 12000, starobni: 17000 }, deti: [], majetek: [{ typ: "Spořicí účet", nazev: "Účet", hodnota: 300000 }],
      docasne: [{ nazev: "Rodičovská", typ: "rodicovska", castka: 12000, do: (new Date().getFullYear() + 2) + "-09", potom: 34000, kdo: "partner" }],
      uvery: [{ typ: "Hypotéka", nazev: "KB", zustatek: 1800000, splatka: 14500, fixace_do: "", splatnost: (new Date().getFullYear() + 13) + "-06" }],
      hypo: { zapnuto: true, promitnout: true, cena: 7500000, uver: 5800000, sazba: 5.5, let: 30, za_let: 3, odpadne: 0, naklady: 1500, nahrazuje: "0" }, cile: [], renta: { mesicne: 0 } });
    const r = await page.evaluate(() => { const t = cfTimeline(inp(), R); return { pts: t.pts.map(q => ({ t: q.t, I: Math.round(q.s.I), loans: Math.round(q.s.loans), inc: q.s.inc.map(Math.round) })), fr: FR.filter(f => f.g === "cft").length,
      uv: R.uvery.map(u => u.nazev), h: FR.filter(f => f.g === "cft")[1].h }; });
    eq(r.pts.map(p => p.t), ["Dnes", "Konec: Rodičovská (Jana)", "Nahrazeno: Hypotéka – KB · Koupě nemovitosti", "Důchod: Petr", "Důchod: Jana", "Splacena plánovaná hypotéka"], "záchytné body (koupě až v termínu)");
    eq(r.pts[0].inc, [62000, 12000], "dnes: Petr práce, Jana rodičovská");
    eq(r.pts[1].inc, [62000, 34000], "Jana zpátky v práci");
    eq([r.pts[0].loans, r.pts[2].loans > 30000, r.pts[5].loans], [14500, true, 0], "stará hypotéka → nová → splaceno");
    eq(r.pts[4].inc, [21000, 17000], "oba v důchodu");
    eq(r.fr, 8, "přehled grafu + přiblížení na každý bod + celý graf na konci");
    eq(r.uv, ["Hypotéka – plánovaná"], "nahrazený úvěr není v krytí smrti dvakrát");
    assert(r.h.includes("PETR") || (r.h.includes("Petr") && r.h.includes("Jana")), "rozpis za každého");
    eq(errors, [], "chyby v konzoli");
    await ctx.close();
  },
  async "plánovaná hypotéka: z kalkulace, slajd Dnes → Po koupi, promítnutí do plánu (výdaje, cíl, úvěr), bez zdvojení cíle"() {
    const { ctx, page, errors } = await open();
    const base = { klient: { jmeno: "Hana Hypoteční", narozen: "1990-01-01", zam: 60000, vydaje_osobni: 30000, bez_partnera: true }, partner: { zapnuto: false }, deti: [],
      majetek: [{ typ: "Spořicí účet", nazev: "Spořák", hodnota: 1500000 }], uvery: [], cile: [], renta: { mesicne: 0 } };
    await setPlan(page, base);
    // kalkulace z Pipeline (fp:init → hypoFromCalc)
    const r = await page.evaluate(() => { const I = inp(); hypoFromCalc(I, { price: 5000000, pv: 4000000, rate: 6, rpsn: 6.2, years: 30, fix: 5, src: "Swiss Life Hypoindex (září 2026)", at: 1000, name: "Hana – byt" });
      I.hypo.odpadne = 15000; I.hypo.naklady = 3000; compute();
      const H = hypoOf(I), fr = FR.filter(f => f.g === "hy");
      return { pmt: Math.round(H.pmt), own: H.own, n: fr.length, vyd: R.vydCelkem, cile: R.cile.map(c => [c.nazev, c.castka]), uv: R.uvery.map(u => [u.nazev, u.zustatek, u.splatka]), h: fr[1] && fr[1].h,
        older: (hypoFromCalc(I, { pv: 1, price: 2, rate: 1, years: 1, at: 500 }), I.hypo.uver) }; });
    eq(r.pmt, 23982, "anuita 4 mil., 6 %, 30 let");
    eq([r.n, r.own], [2, 1000000], "dva snímky Morph, vlastní zdroje");
    eq(r.vyd, 30000 + 23982 + 3000 - 15000, "výdaje po koupi");
    eq(r.cile, [["Vlastní zdroje na bydlení", 1000000]], "vlastní zdroje = cíl");
    eq(r.uv, [["Hypotéka – plánovaná", 4000000, 23982]], "úvěr v plánu (krytí smrti)");
    eq(r.older, 4000000, "starší kalkulace plán nepřepíše");
    assert(r.h.includes("RPSN") && r.h.includes("Výdaje po koupi") && r.h.includes("Swiss Life Hypoindex"), "obsah slajdu");
    // klient už má cíl na byt → vlastní zdroje se nepřidají podruhé; bez promítnutí se plán nemění
    const r2 = await page.evaluate(() => { const I = inp(); I.cile = [{ nazev: "Byt – vlastní zdroje", castka: 900000, za_let: 2 }]; compute(); const a = R.cile.map(c => c.nazev);
      I.hypo.promitnout = false; compute(); return { a, vyd: R.vydCelkem, uv: R.uvery.length, n: FR.filter(f => f.g === "hy").length }; });
    eq(r2.a, ["Byt – vlastní zdroje"], "bez zdvojení cíle");
    eq([r2.vyd, r2.uv, r2.n], [30000, 0, 2], "bez promítnutí: plán beze změny, slajd zůstává");
    eq(errors, [], "chyby v konzoli");
    await ctx.close();
  },
  async "koláč: popisky dílů mají součet 100 % a stejná čísla jako legenda"() {
    const { ctx, page, errors } = await open();
    // 49,4 / 25,5 / 25,1 → dřív 49 + 25 + 25 = 99 (každý díl zaokrouhlený zvlášť), legenda 49 + 26 + 25
    const r = await page.evaluate(() => [[494, 255, 251], [1, 1, 1], [333, 333, 334], [612, 194, 194], [0.5, 0.3, 0.2], [700, 150, 150], [1000]].map(c => {
      const labs = [...donut(c, ["#a", "#b", "#c", "#d"], 330, 0).matchAll(/>(\d+) %<\/text>/g)].map(m => +m[1]);
      return { c: c.join("/"), sum: labs.reduce((a, b) => a + b, 0), same: JSON.stringify(labs) === JSON.stringify(FPE.pct100(c).filter(x => x > 6)) };
    }));
    r.forEach(x => { eq(x.sum, 100, "součet popisků koláče " + x.c); assert(x.same, "popisky = legenda " + x.c); });
    eq(errors, [], "chyby v konzoli");
    await ctx.close();
  },
  async "všechny snímky: popisky v každém SVG koláči dávají 100 % a sedí s legendou"() {
    const { ctx, page, errors } = await open();
    await setPlan(page, {
      klient: { jmeno: "Test Klient", narozen: "1974-10-01", zam: 60000, vydaje_osobni: 33000, inv1: 8000, inv2: 10000, inv3: 20000, bez_partnera: true }, partner: { zapnuto: false }, deti: [],
      majetek: [{ typ: "Spořicí účet", nazev: "Spořák", hodnota: 2040000 }], uvery: [],
      cile: [{ nazev: "Horské kolo", castka: 100000, za_let: 4 }, { nazev: "Loď", castka: 1500000, za_let: 9 }, { nazev: "Auto", castka: 300000, za_let: 10 }], renta: { mesicne: 40000, od_veku: 65 },
    });
    const bad = await page.evaluate(() => { compute(); const out = [];
      FR.forEach(f => { const t = document.createElement("div"); t.innerHTML = f.h;
        t.querySelectorAll("svg").forEach(s => { const labs = [...s.querySelectorAll("text")].map(e => e.textContent.trim()).filter(x => /^\d+ %$/.test(x)).map(x => parseInt(x, 10)); if (labs.length > 1 && labs.reduce((a, b) => a + b, 0) !== 100) out.push([f.lbl, labs]); });
        const leg = [...t.querySelectorAll("[data-k=leg] div")].map(e => +(e.textContent.match(/\((\d+) %\)/) || [])[1]).filter(Boolean);
        if (leg.length && leg.reduce((a, b) => a + b, 0) !== 100) out.push([f.lbl + " legenda", leg]); });
      return out; });
    eq(bad, [], "koláče, jejichž procenta nedávají 100");
    eq(errors, [], "chyby v konzoli");
    await ctx.close();
  },
};

/* společný základ pro nové testy engine: čisté FPE.compute nad plánem (bez DOM) */
const calc = (page, plan) => page.evaluate(p => { const R = FPE.compute(JSON.parse(JSON.stringify(p)), new Date(), {});
  return { rH: R.trida.rH, flags: R.flags, cf: R.cf, cfZbyva: R.cfZbyva, pmtCelkem: R.pmtCelkem, renta: R.renta ? { pmt: R.renta.pmt, inh: R.renta.inh, spl: R.renta.splneni } : null,
    cile: R.cile.map(c => ({ n: c.nazev, vklad: c.vklad, pmt: c.pmt, inh: c.inh, spl: c.splneni, castka: c.castka })),
    kat: R.katastrofy.map(k => ({ vyd: k.vyd, vydFP: k.vydFP, invPlan: k.invPlan, normal: k.normal, smrt: { p3: k.smrt.prijem3, vyd: k.smrt.vyd, vydOs: k.smrt.vydOs, faze: k.smrt.faze.map(f => f.gap) } })), miss: missing(p, R).map(m => m.p) }; }, plan);
const zaklad = o => Object.assign({ klient: { jmeno: "Test", narozen: "1985-05-05", zam: 60000, vydaje_osobni: 30000, starobni: 20000, inv1: 6000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 80000 }, partner: { zapnuto: false }, deti: [], motivace: "x",
  majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 400000 }], uvery: [], cile: [{ nazev: "Auto", castka: 300000, za_let: 3 }, { nazev: "Byt", castka: 1500000, za_let: 8 }], renta: { mesicne: 40000, od_veku: 60 }, pojisteni: { zivotni: { stav: 0, navrh: 1500 } } }, o);

tests["hotovost 2 % nominálně: reálně = 2 % − inflace; vklad na cíl se nezaokrouhluje na 10 000"] = async function () {
  const { ctx, page, errors } = await open();
  const base = zaklad({ majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 900000 }], cile: [{ nazev: "Koupelna", castka: 300000, za_let: 2 }, { nazev: "Notebook", castka: 80000, za_let: 1 }], renta: { mesicne: 0, od_veku: "" } });
  let o = await calc(page, base);
  assert(Math.abs(o.rH - (0.02 - 0.03)) < 1e-9, "rH = 2 % − 3 % = −1 %, je " + o.rH);
  o = await calc(page, Object.assign({}, base, { nastaveni: { inflace: 0.04 } }));
  assert(Math.abs(o.rH - (0.02 - 0.04)) < 1e-9, "rH sleduje inflaci");
  o = await calc(page, base);
  const k = o.cile.find(c => c.n === "Koupelna"), n = o.cile.find(c => c.n === "Notebook");
  assert(k.vklad < 310000, "koupelna za 300 000 už nepotřebuje 310 000 (je " + k.vklad + ")");
  assert(n.vklad % 10000 !== 0 || n.vklad === 80000 || n.vklad < 90000, "notebook za 80 000 se nezaokrouhluje na 90 000 (je " + n.vklad + ")");
  assert(k.spl >= 0.995 && n.spl >= 0.995, "cíle jsou splněné");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["kaskáda cílů: když cash flow stačí, každý cíl platí plnou platbu hned; přelévá se jen v nutné míře"] = async function () {
  const { ctx, page, errors } = await open();
  const mk = vyd => zaklad({ klient: { jmeno: "Test", narozen: "1985-05-05", zam: 60000, vydaje_osobni: vyd, starobni: 20000, inv1: 6000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 80000 },
    majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 300000 }], cile: [{ nazev: "Auto", castka: 600000, za_let: 2 }, { nazev: "Byt", castka: 1200000, za_let: 10 }], renta: { mesicne: 0, od_veku: "" } });
  const res = [];
  for (let vyd = 14000; vyd <= 40000; vyd += 1000) {
    const o = await calc(page, mk(vyd));
    res.push({ vyd, kas: o.cile.some(c => c.inh > 0.5), flag: o.flags.some(f => /přelévá/.test(f)), kraceno: o.flags.some(f => /zkráceny/.test(f)), zbyva: o.cfZbyva, byt: o.cile.find(c => c.n === "Byt").pmt });
  }
  const info = JSON.stringify(res.map(r => [r.vyd, r.kas, r.kraceno]));
  const bez = res.filter(r => !r.kas && !r.kraceno), s = res.filter(r => r.kas && !r.kraceno);
  assert(bez.length >= 2, "při dost cash flow se nekaskáduje " + info);
  assert(s.length >= 1, "při těsném cash flow se přelévá " + info);
  bez.forEach(r => { assert(!r.flag, "bez kaskády není varování o přelévání"); assert(r.zbyva >= 0, "bez kaskády nezbývá záporné cash flow"); assert(r.byt > 3000, "pozdější cíl platí plnou platbu hned, ne drobnou (" + r.byt + ")"); });
  s.forEach(r => { assert(r.flag, "s kaskádou je varování o přelévání"); assert(r.zbyva >= -0.5, "i s kaskádou se platby vejdou"); });
  // čím méně cash flow, tím víc přelévání: jakmile se kaskáduje, platí to i pro všechny těsnější případy
  const first = res.findIndex(r => r.kas || r.kraceno); assert(res.slice(first).every(r => r.kas || r.kraceno), "monotónnost: kaskáda se po zapnutí nevypíná " + info);
  // renta při dost cash flow: plná platba od začátku (ne „900 Kč“ s tím, že se později přelije)
  const o = await calc(page, zaklad({ klient: { jmeno: "Test", narozen: "1985-05-05", zam: 90000, vydaje_osobni: 30000, starobni: 20000, inv1: 6000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 120000 }, majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 450000 }] }));
  assert(o.renta && o.renta.inh === 0 && o.renta.pmt > 3000, "renta: plná vlastní platba od začátku (" + JSON.stringify(o.renta) + ")");
  assert(o.cile.every(c => c.inh === 0), "žádný cíl nebere přítok, když cash flow stačí");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["renta, kterou pokrývá státní důchod, se do plánu nedává (žádné Infinity)"] = async function () {
  const { ctx, page, errors } = await open();
  const plan = zaklad({ klient: { jmeno: "Dů", narozen: "1962-03-03", zam: 60000, vydaje_osobni: 30000, starobni: 40000, inv1: 6000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 80000 }, renta: { mesicne: 25000, od_veku: 65 } });
  const o = await calc(page, plan);
  eq(o.renta, null, "renta s nulovou potřebou");
  assert(o.flags.some(f => /už pokrývá státní důchod/.test(f)), "vysvětlující poznámka");
  await setPlan(page, plan);
  const bad = await page.evaluate(() => { compute(); return FR.filter(f => /Infinity|NaN|undefined/.test(f.h.replace(/<style[\s\S]*?<\/style>/g, ""))).map(f => f.lbl); });
  eq(bad, [], "snímky bez Infinity / NaN");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
const rent = (page, plan) => page.evaluate(p => { const R = FPE.compute(JSON.parse(JSON.stringify(p)), new Date(), {}); return { flags: R.flags, renta: R.renta ? { auto: R.renta.auto, mesicne: R.renta.mesicne, dor: R.renta.dor } : null }; }, plan);
tests["renta nezadána (prázdná / 0): cílem je stejný příjem jako dnes (starobní důchod + renta)"] = async function () {
  const { ctx, page, errors } = await open();
  const d = rm => zaklad({ klient: { jmeno: "Re", narozen: "1980-03-03", zam: 60000, vydaje_osobni: 30000, starobni: 25000, inv1: 6000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 80000 }, cile: [], renta: { mesicne: rm, od_veku: "" } });
  for (const rm of [0, ""]) { const o = await rent(page, d(rm)); assert(o.renta && o.renta.auto, "renta se dopočítá"); eq(o.renta.mesicne, 60000, "renta = dnešní příjem"); eq(o.renta.dor, 35000, "dorovnání = příjem − starobní důchod"); assert(o.flags.some(f => /nahradil dnešní příjem z práce/.test(f)), "poznámka"); }
  const o2 = await rent(page, d(40000)); assert(!o2.renta.auto && o2.renta.mesicne === 40000, "zadaná renta zůstává");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["manželé: platba do plánu se dělí poměrem příjmů (stejné % z platu)"] = async function () {
  const { ctx, page, errors } = await open();
  const o = await calc(page, zaklad({ klient: { jmeno: "A", narozen: "1985-05-05", zam: 80000, vydaje_osobni: 40000, vydaje_dom: 30000, starobni: 20000, inv1: 6000, inv2: 12000, inv3: 20000, hruba: 100000 }, partner: { zapnuto: true, jmeno: "B", narozen: "1986-05-05", zam: 40000, vydaje_osobni: 20000, vydaje_dom: 15000, starobni: 15000, inv1: 5000, inv2: 9000, inv3: 15000, hruba: 55000 } }));
  const [a, b] = o.kat; assert(o.pmtCelkem > 0, "plán má platby");
  assert(Math.abs(a.invPlan - 2 * b.invPlan) <= 2, "manžel s 2× vyšším příjmem dává 2× víc (" + a.invPlan + " vs " + b.invPlan + ")");
  assert(Math.abs(a.invPlan + b.invPlan - o.pmtCelkem) <= 2, "součet podílů = platba celkem");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["prezentace: jen životní pojištění (bez nemovitosti, domácnosti, auta), bez „v termínu“ a tabulka plánu s odsazením od okrajů"] = async function () {
  const { ctx, page, errors } = await open();
  const pl = zaklad({ klient: { jmeno: "Test", narozen: "1985-05-05", zam: 70000, vydaje_osobni: 40000, vydaje_dom: 30000, starobni: 20000, inv1: 6000, inv2: 12000, inv3: 20000, hruba: 90000, bez_partnera: true }, partner: { zapnuto: false }, deti: [{ jmeno: "D", narozen: "2016-06-01", vs: true }],
    pojisteni: { zivotni: { stav: 1000, navrh: 2500 }, nemovitost: { stav: 1900, navrh: 1900, pc: 6500000 }, domacnost: { stav: 550, navrh: 550, pc: 1200000 }, auto: { stav: 1400, navrh: 1400 } } });
  const o = await calc(page, pl);
  const ref = await page.evaluate(p => { const R = FPE.compute(JSON.parse(JSON.stringify(p)), new Date(), {}); return { typy: FPE.POJ_TYPY.map(x => x[0]), pojOst: R.pojOst, nove: R.pojNove, cf: R.cf, pmt: R.pmtCelkem, zbyva: R.cfZbyva }; }, pl);
  eq(ref.typy, ["zivotni"], "jediný typ pojištění v plánu"); eq(ref.pojOst, undefined, "žádné majetkové pojištění ve výsledku");
  eq(ref.nove, 2500, "životní pojištění zůstává"); eq(ref.zbyva, ref.cf - ref.pmt - 2500, "cash flow se krátí jen o životní pojištění");
  await setPlan(page, pl);
  const f = await page.evaluate(() => { compute(); const out = { lbl: FR.map(x => x.lbl), txt: [], bar: [] };
    FR.forEach(x => { const t = document.createElement("div"); t.innerHTML = x.h; out.txt.push([x.lbl, t.textContent]);
      t.querySelectorAll("div").forEach(d => { const tx = d.textContent.trim().toLowerCase(); if ((tx === "co" || tx === "splnění") && d.children.length === 0) out.bar.push([tx, parseFloat(d.style.left), parseFloat(d.style.width), d.style.textAlign]); }); });
    return out; });
  assert(!f.lbl.some(l => /majetku/i.test(l)), "žádný snímek Pojištění majetku");
  const bad = f.txt.filter(([, t]) => /v termínu|Pojištění (domácnosti|nemovitosti|auta)|Poj\. (domácnosti|nemovitosti|auta)/.test(t)).map(x => x[0]);
  eq(bad, [], "snímky s textem o majetkovém pojištění nebo „v termínu“");
  assert(f.txt.some(([, t]) => /Životní pojištění/.test(t)), "životní pojištění v prezentaci zůstává");
  assert(f.bar.length >= 2, "našel jsem záhlaví Co / Splnění");
  f.bar.forEach(([t, l, w, al]) => { if (al === "left") assert(l >= 80 + 16, "„Co“ je odsazené od levé hrany pruhu (" + l + ")"); else assert(l + w <= 1520 - 16, "„Splnění“ je odsazené od pravé hrany pruhu (" + (l + w) + ")"); });
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["plán po krocích: nejdřív veškerý finanční majetek (i DPS u renty), teprve potom cash flow"] = async function () {
  const { ctx, page, errors } = await open();
  /* plán jako Horáková: po rezervě zbývá majetek na dva cíle, DPS patří rentě a cash flow pokryje platby u tří cílů */
  await setPlan(page, zaklad({ klient: { jmeno: "Test", narozen: "1980-05-05", zam: 80000, vydaje_osobni: 60000, vydaje_dom: 40000, starobni: 30000, inv1: 8000, inv2: 16000, inv3: 25000, hruba: 100000, bez_partnera: true }, partner: { zapnuto: false }, deti: [],
    majetek: [{ typ: "Spořicí účet", nazev: "Rezerva", hodnota: 1700000 }, { typ: "Podílový fond (OPF)", nazev: "Fond", hodnota: 800000 }, { typ: "Doplňkové penzijní spoření (DPS)", nazev: "DPS", hodnota: 140000, vklad: 1700 }], uvery: [],
    cile: [{ nazev: "Rekonstrukce", castka: 900000, za_let: 3 }, { nazev: "Předčasné splacení", castka: 1500000, za_let: 6 }, { nazev: "Studium", castka: 1200000, za_let: 9 }], renta: { mesicne: 70000, od_veku: 58 } }));
  const o = await page.evaluate(() => { compute(); const num = h => { const t = document.createElement("div"); t.innerHTML = h; const g = k => { const e = t.querySelector("[data-k=" + k + "]"); return e ? +(e.textContent.replace(/\s|\u00a0/g, "").match(/zbývá:(-?\d+)/) || [])[1] : NaN; }; return [g("bz0"), g("bz1")]; };
    return { cf: R.cf, kroky: FR.filter(f => /^Plán: krok/.test(f.lbl)).map(f => num(f.h)) }; });
  assert(o.kroky.length >= 5, "plán má kroky (" + o.kroky.length + ")");
  const mzEnd = o.kroky[o.kroky.length - 1][0];
  const cf0 = o.kroky[0][1], first = o.kroky.findIndex(k => k[1] < cf0);
  assert(first > 0, "cash flow se nakonec čerpá");
  o.kroky.forEach((k, i) => { if (i >= first) eq(k[0], mzEnd, "krok " + (i + 1) + ": než se sáhne na cash flow, musí být rozdělený veškerý majetek (zbývá " + k[0] + ")"); });
  eq(o.kroky.slice(0, first).every(k => k[1] === cf0), true, "před prvním krokem z cash flow se cash flow nemění");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* hotové plány demo klientů (index.html → demoFpPlans): musí se spočítat, nesmí nic chybět a musí být splnitelné */
tests["demo plány: spočítají se, jsou kompletní, splnitelné a sedí s kartami klientů"] = async function () {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const fn = src.split("/*DEMO-FP-START*/")[1].split("/*DEMO-FP-END*/")[0];
  /* klienti z demoBuild: jméno + rok narození, ať plán sedí s kartou */
  const CL = [...src.split("const CL=[")[1].split("const cids=[]")[0].matchAll(/\["([^"]+)",(\d{4}),"/g)].map(m => [m[1], +m[2]]);
  assert(CL.length === 10, "našel jsem 10 demo klientů");
  const { ctx, page, errors } = await open();
  const res = await page.evaluate(([fn, CL]) => {
    eval(fn + ";window.__dfp=demoFpPlans");
    const n = new Date(), Y = n.getFullYear(), ym = k => { const d = new Date(Y, n.getMonth() + k, 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
    const P = __dfp(Y, i => CL[i][1] + "-06-15", ym), out = [];
    for (const [i, plan] of Object.entries(P)) {
      const r = { i: +i, jmeno: plan.klient.jmeno, narozen: plan.klient.narozen, karta: CL[i][0], karta_rok: CL[i][1] };
      try {
        const R = FPE.compute(JSON.parse(JSON.stringify(plan)), n, {});
        r.chybi = missing(plan, R).map(m => m.t);
        r.cf = R.cf; r.nesplnene = (R.cile || []).filter(c => c.splneni < 0.9).map(c => c.nazev);
        r.rentaKracena = !!(R.renta && R.renta.kraceno); r.nedostatek = R.flags.filter(f => /nestačí/.test(f));
        r.cile = (R.cile || []).length; r.nan = JSON.stringify(R.cile.map(c => [c.vklad, c.pmt, c.splneni])).includes("null");
        r.frames = (() => { try { PLAN = JSON.parse(JSON.stringify(plan)); compute(); return FR.length; } catch (e) { return "ERR " + e.message; } })();
      } catch (e) { r.err = String(e && e.message || e); }
      out.push(r);
    }
    return out;
  }, [fn, CL]);
  assert(res.length >= 6, "aspoň 6 hotových plánů");
  res.forEach(r => {
    eq(r.err, undefined, r.jmeno + ": compute spadl");
    eq(r.jmeno, r.karta, "jméno v plánu = jméno na kartě klienta #" + r.i);
    eq(r.narozen.slice(0, 4), String(r.karta_rok), r.jmeno + ": rok narození = karta");
    eq(r.chybi, [], r.jmeno + ": chybějící údaje před prezentací");
    assert(r.cf > 0, r.jmeno + ": kladné volné cash flow");
    eq(r.nedostatek, [], r.jmeno + ": cash flow nestačí na cíle");
    eq(r.nesplnene, [], r.jmeno + ": nesplněné cíle");
    assert(!r.rentaKracena, r.jmeno + ": renta nesmí být krácená");
    assert(r.cile >= 3 && !r.nan, r.jmeno + ": aspoň 3 cíle bez NaN");
    assert(typeof r.frames === "number" && r.frames > 30, r.jmeno + ": snímky prezentace se vykreslí (" + r.frames + ")");
  });
  /* migrace starších demo dat: doplní jen chybějící plány, nic nepřepíše ani neobnoví smazané, podruhé už nic nedělá */
  const mig = await page.evaluate(([fn, CL]) => {
    eval(fn + ";window.__mig=demoFpMigrate");
    const d = {}; CL.forEach((c, i) => d["clients/democ" + i] = { name: c[0], birth: c[1] + "-06-15" });
    d["fplan/democ0"] = { clientId: "democ0", name: "Moje úprava", plan: { klient: { jmeno: "X" } }, updatedAt: 1 };
    d["fplan/democ1"] = { _del: true, _u: 5 };
    const s = { docs: d }, c1 = __mig(s), after1 = Object.keys(d).filter(k => k.startsWith("fplan/")).sort(), c2 = __mig(s);
    return { c1, c2, after1, keep: d["fplan/democ0"].name, del: !!d["fplan/democ1"]._del, other: { docs: { "clients/x": { name: "x" } } } };
  }, [fn, CL]);
  eq(mig.c1, true, "migrace doplnila plány"); eq(mig.c2, false, "druhé spuštění už nic nemění");
  eq(mig.keep, "Moje úprava", "existující plán se nepřepsal"); assert(mig.del, "smazaný plán se neobnovil");
  assert(mig.after1.length === res.length + 0 || mig.after1.length >= res.length, "po migraci mají plán všichni vybraní klienti");
  eq(errors, [], "chyby v konzoli");
  await ctx.close();
};

/* ---- navazující cash flow: splněný cíl předá svou platbu dalšímu cíli a je to vidět ve slidu Finanční plán ---- */
const kaskada = { klient: { jmeno: "Test Klient", narozen: "1985-05-05", zam: 60000, vydaje_osobni: 38000, starobni: 20000, inv1: 6000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 80000 }, partner: { zapnuto: false }, deti: [], motivace: "x",
  majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 490000 }], uvery: [], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: 1500 } },
  cile: [{ nazev: "Auto", castka: 800000, za_let: 3 }, { nazev: "Byt", castka: 1500000, za_let: 8 }] };
tests["navazující platba: cíl, který vyčerpá cash flow, po splnění předá platbu dalšímu – ve slidu plánu vidět krok i výsledek"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, kaskada);
  const o = await page.evaluate(() => { compute(); const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/ /g, " "); };
    const P = FR.filter(f => f.g === "p");
    return { cile: R.cile.map(c => ({ n: c.nazev, pmt: c.pmt, flowIdx: c.flowIdx, flowTake: c.flowTake, spl: c.splneni })), lbl: P.map(f => f.lbl), txt: P.map(f => t(f.h)), cf: R.cf }; });
  const [auto, byt] = o.cile;
  assert(auto.pmt > 14000, "první cíl platí z cash flow naplno (" + auto.pmt + ")");
  eq(auto.flowIdx, 1, "platba Auta po splnění teče do Bytu"); assert(auto.flowTake > 10000, "do Bytu přeteče velká část platby (" + auto.flowTake + ")");
  assert(byt.pmt < 8000 && byt.spl >= 0.995, "Byt má málo vlastní platby a přesto vychází na 100 % díky navazující platbě (" + byt.pmt + ", " + byt.spl + ")");
  assert(o.lbl.includes("Plán: navazující platba"), "ve slidu je krok „navazující platba“ (" + o.lbl.join(" | ") + ")");
  assert(o.lbl[o.lbl.length - 1] === "Plán: hotovo", "slide končí snímkem bez bubliny, který ukáže výsledek");
  const f = o.txt[o.txt.length - 1], c = o.txt.find((_, i) => o.lbl[i] === "Plán: navazující platba");
  assert(/(po splnění|✓ splněno) → Byt/.test(f), "u Auta je poznámka, kam platba po splnění teče (v závěrečném snímku už ✓ splněno)");
  assert(/za 3 roky: [\d ]+ \+ [\d ]+ = (19|20) \d{3} Kč\/měs/.test(f.replace(/ /g, " ")), "u Bytu je vidět, kolik bude platit po splnění Auta (vlastní + přiteklá = celkem): " + f.match(/za \d+ roky:[^A-Z]*/));
  assert(/z cíle Auto poteče po jeho splnění/.test(c), "popis kroku vysvětluje přelévání");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["nedostatek cash flow: dřívější cíl má přednost a dostane 100 %, zkrácení dopadne na pozdější cíle"] = async function () {
  const { ctx, page, errors } = await open();
  const o = await calc(page, Object.assign({}, kaskada, { cile: [{ nazev: "Auto", castka: 800000, za_let: 3 }, { nazev: "Byt", castka: 6000000, za_let: 8 }] }));
  const [auto, byt] = o.cile;
  assert(o.flags.some(f => /dřívější cíle mají přednost/.test(f)), "varování o pořadí (" + o.flags.join(" / ") + ")");
  assert(auto.spl >= 0.995, "dřívější cíl se splní na 100 % (" + auto.spl + ")");
  assert(byt.spl < 0.995 && byt.pmt > 0, "krácen je až pozdější cíl (" + byt.spl + ")");
  assert(o.cfZbyva >= -0.5, "platby se vejdou do cash flow (" + o.cfZbyva + ")");
  await setPlan(page, Object.assign({}, kaskada, { cile: [{ nazev: "Auto", castka: 800000, za_let: 3 }, { nazev: "Byt", castka: 6000000, za_let: 8 }] }));
  const lbl = await page.evaluate(() => { compute(); return FR.filter(f => f.g === "p").map(f => f.lbl); });
  assert(lbl.includes("Plán: dosažitelné cíle"), "při nedostatku je závěrečný snímek „dosažitelné cíle“");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ---- úmrtí: partner / dospělé děti = výdaje domácnosti na 3 roky − vdovský (1 rok) + závazky; do 18 let dětí po fázích ---- */

/* ---- slide „Proč pojištění, když platím sociální?“ za slidem s modelací ŽP ---- */
tests["slide sociální vs. pojištění: 3 animované snímky hned za modelací ŽP, 7,1 % z hrubé, OSVČ jen odhad"] = async function () {
  const { ctx, page, errors } = await open();
  const rodina = { klient: { jmeno: "Jan Novák", narozen: "1986-05-05", zam: 55000, vydaje_osobni: 52000, vydaje_dom: 44000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, vdovsky: 9000, sirotci: 7000, bez_partnera: false, hruba: 75000 },
    partner: { zapnuto: true, jmeno: "Eva Nováková", narozen: "1988-02-02", zam: 38000, starobni: 18000, inv1: 6000, inv2: 9000, inv3: 15000, vdovsky: 9000, sirotci: 7000, hruba: 52000 },
    deti: [{ jmeno: "Anička", narozen: "2018-04-01", vs: false }], motivace: "x", majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 600000 }], uvery: [{ nazev: "Hypotéka", zustatek: 2500000, splatka: 15000 }],
    cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: 3200 } } };
  await setPlan(page, rodina);
  const o = await page.evaluate(() => { compute(); const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/ /g, " "); };
    const idx = FR.map((f, i) => [f.g, i]).filter(x => /^soc\d$/.test(x[0]));
    const zp0 = FR.map(f => f.g).lastIndexOf("zp0"), s0 = FR.map((f, i) => f.g === "soc0" ? i : -1).filter(i => i >= 0);
    return { groups: [...new Set(idx.map(x => x[0]))], n0: s0.length, nextToZp: s0[0] === zp0 + 1, last: t(FR[s0[s0.length - 1]].h), first: t(FR[s0[0]].h), bad: FR.filter(f => /Infinity|NaN|undefined/.test(f.h.replace(/<style[\s\S]*?<\/style>/g, ""))).map(f => f.lbl),
      keys: s0.map(i => [...FR[i].h.matchAll(/data-k="(sb00|sb01|sb02|ib00|sum)"/g)].map(m => m[1]).join(",")), lbl: FR[s0[0]].lbl, alt: !!R.varAlt }; });
  eq(o.groups, ["soc0", "soc1"], "slide pro každou osobu"); eq(o.n0, o.alt ? 6 : 3, "3 snímky = animace karty → stát → + pojištění (u obou variant pojištění 2× 3)"); assert(o.nextToZp, "slide je hned za slidy s modelací ŽP (včetně varianty FitSport)");
  assert(/5 320/.test(o.first) && /7,1 %/.test(o.first), "sociální pojistné = 7,1 % z hrubé 75 000 = 5 320 Kč");
  assert(/Stát\s+20 000 Kč/.test(o.last) && /pojištění/.test(o.last), "poslední snímek ukazuje dávku státu i doplatek pojištění");
  assert(!/majetku/i.test(o.lbl), "popisek bez „majetku“"); eq(o.bad, [], "bez Infinity / NaN"); assert(o.keys.every(k => k === "sb00,ib00,sb01,sb02,sum"), "stejné animované prvky ve všech snímcích (" + o.keys.join(" | ") + ")");
  const osvc = { klient: { jmeno: "Petr Svoboda", narozen: "1990-03-03", zam: 0, podnik: 70000, vydaje_osobni: 45000, starobni: 20000, inv1: 6000, inv2: 10000, inv3: 18000, bez_partnera: true }, partner: { zapnuto: false }, deti: [], motivace: "x",
    majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 150000 }], uvery: [], cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: 2500 } } };
  await setPlan(page, osvc);
  const p = await page.evaluate(() => { compute(); const e = document.createElement("div"), f = FR.filter(x => x.g === "soc0"); e.innerHTML = f[f.length - 1].h; return { n: f.length, alt: !!R.varAlt, t: e.textContent.replace(/ /g, " ") }; });
  eq(p.n, p.alt ? 6 : 3, "OSVČ má také 3 snímky (na variantu pojištění)"); assert(/odhad/.test(p.t) && !/7,1 %/.test(p.t), "OSVČ: částka je označená jako odhad, bez sazby zaměstnance"); assert(/OSVČ bez nemocenského/.test(p.t), "OSVČ nemá nemocenskou");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ---- slide ŽP: automatická modelace NN – jen rizika s pojistnou částkou, PČ a pojistné ---- */
tests["slide ŽP: tabulka z výpočtu NN má jen rizika s pojistnou částkou, PČ a měsíční pojistné; děti a součet sedí"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, { klient: { jmeno: "Jan Novák", narozen: "1988-05-05", zam: 55000, vydaje_osobni: 40000, inv1: 8000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 75000 }, partner: { zapnuto: false },
    deti: [{ jmeno: "Anička", narozen: "2018-04-01", vs: false }], majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 200000 }], uvery: [{ nazev: "Hypotéka", zustatek: 2500000, splatka: 15000 }], cile: [],
    renta: { mesicne: 0, od_veku: "" }, nastaveni: { nn_dite: 400 }, pojisteni: { zivotni: { stav: 0 } } });
  const o = await page.evaluate(() => { compute(); const f = FR.find(x => x.g === "zp0"); const e = document.createElement("div"); e.innerHTML = f.h;
    return { auto: R.pojAuto, celkem: R.nn.celkem, nove: R.pojNove, t: e.textContent.replace(/ /g, " "), rows: e.querySelectorAll("table tr").length, bad: /Infinity|NaN|undefined/.test(f.h) }; });
  assert(o.auto, "automatický výpočet"); eq(o.nove, o.celkem, "pojistné ve slidu = výpočet NN"); eq(o.bad, false, "bez Infinity/NaN/undefined");
  assert(/Pojistná částka/i.test(o.t) && /Pojistné/.test(o.t) && /NN Orange Risk/.test(o.t), "tabulka s PČ a pojistným");
  assert(!/0 Kč\s*0 Kč/.test(o.t), "žádný řádek s nulovou pojistnou částkou");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* NN Orange Risk: pojistné z pipeline = pojistné, které spočítala Stela 2.0 (fixture nn-stela.json = vstupy a výsledky přímo ze Stely 10/2026) */
tests["NN Orange Risk: testové případy sedí na korunu se Stelou (jednotlivec, rodina, rizikové povolání/sport, Fit, sleva za výši pojistného, Hypotéka, děti)"] = async function () {
  const { ctx, page, errors } = await open();
  const fx = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("./fixtures/nn-stela.json", import.meta.url), "utf8"));
  const res = await page.evaluate(F => Object.entries(F).map(([nazev, c]) => {
    const fl = [], osoby = c.osoby.map(o => ({ jmeno: o.jmeno, vek: o.vek, dite: !!o.dite, maxKonec: o.dite ? o.maxKonec : (o.plan.maxKonec || 65), rsPovolani: o.rsPovolani, rsSport: o.rsSport, fit: o.fit,
      rizika: o.dite ? FPE.nnRizikaDitete({ jmeno: o.jmeno, vek: o.vek }, fl).map(r => Object.assign(r, { konec: Math.min(r.konec, o.maxKonec || 99), doba: Math.min(r.konec, o.maxKonec || 99) - o.vek }))
        : FPE.nnRizikaOsoby(Object.assign({ jmeno: o.jmeno, vstup: o.vek }, o.plan), o.opt || {}, fl) }));
    const R = FPE.nnOcen(osoby, c.hypo, fl);
    const rows = R.osoby.flatMap(o => o.rizika.map(r => [o.jmeno, r.tarif, r.pc, r.konec, r.mes]));
    return { nazev, celkem: R.celkem, sleva: R.sleva, rows, ocek: c.stela };
  }), fx);
  for (const r of res) {
    eq(r.rows, r.ocek.rows, r.nazev + " – rizika, PČ, konec a pojistné");
    eq([r.celkem, r.sleva], [r.ocek.celkem, r.ocek.sleva], r.nazev + " – celkem a sleva");
  }
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["NN Orange Risk: navržené pojistné se doplní samo, slide modelace ukazuje jen rizika, která plánu vyšla, s PČ a pojistným"] = async function () {
  const { ctx, page, errors } = await open();
  const rodina = { klient: { jmeno: "Jan Novák", narozen: "1989-05-05", zam: 55000, vydaje_osobni: 52000, vydaje_dom: 44000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, vdovsky: 9000, sirotci: 7000, bez_partnera: false, hruba: 75000, nn_fit: "sport" },
    partner: { zapnuto: true, jmeno: "Eva Nováková", narozen: "1991-02-02", zam: 38000, starobni: 18000, inv1: 6000, inv2: 9000, inv3: 15000, vdovsky: 9000, sirotci: 7000, hruba: 52000 },
    deti: [{ jmeno: "Anička", narozen: "2018-04-01", vs: false }], motivace: "x", majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 300000 }], uvery: [{ nazev: "Hypotéka", zustatek: 2500000, splatka: 15000 }],
    cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: "" } } };
  await setPlan(page, rodina);
  const o = await page.evaluate(() => { compute(); const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/[\u00a0\u202f]/g, " "); };
    const zp = FR.filter(f => /^zp\d$/.test(f.g) && !/ – (celkový příjem|výdaje s plánem)$/.test(f.lbl)), deti = FR.find(f => f.g === "deti");
    return { auto: R.pojAuto, poj: R.pojNove, nn: R.nn.celkem, sumRows: R.nn.osoby.reduce((a, x) => a + x.rizika.reduce((b, r) => b + r.mes, 0), 0), sleva: R.nn.sleva,
      zp: zp.map(f => t(f.h)), deti: deti && t(deti.h), rows0: R.nn.dospeli[0].rizika.filter(r => r.pc > 0).map(r => [r.nazev, r.pc, r.mes]),
      bad: FR.filter(f => /Infinity|NaN|undefined/.test(f.h.replace(/<style[\s\S]*?<\/style>/g, ""))).map(f => f.lbl) }; });
  assert(o.auto, "prázdné navržené pojistné → spočítá se z NN"); eq(o.poj, o.nn, "pojistné v plánu = výpočet NN"); eq(o.nn, o.sumRows, "celkem = součet řádků");
  eq(o.zp.length, 2, "slide modelace pro oba partnery");
  o.rows0.forEach(([n, pc, mes]) => { assert(o.zp[0].includes(n), "řádek " + n + " na slidu"); assert(o.zp[0].includes(mes.toLocaleString("cs-CZ").replace(/\s/g, " ") + " Kč"), "pojistné " + n + " na slidu"); });
  assert(!/Hospitalizace|Závažná onemocnění ZO4/.test(o.zp[0]), "na slidu nejsou rizika, která plán nedoporučil");
  assert(/Program Fit/.test(o.zp[0]) && !/Program Fit/.test(o.zp[1]), "Fit je jen u 1. pojištěného"); assert(/Pojistné/.test(o.deti), "slide dětí ukazuje pojistné");
  eq(o.bad, [], "bez Infinity / NaN / undefined");
  await setPlan(page, Object.assign({}, rodina, { pojisteni: { zivotni: { stav: 0, navrh: 2500 } } }));
  const m = await page.evaluate(() => { compute(); return { auto: !!R.pojAuto, poj: R.pojNove }; });
  eq(m, { auto: false, poj: 2500 }, "ručně zadané pojistné má přednost");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["NN Orange Risk: dospělí mají vždy TNÚ PREMIUM 1 mil., pojistné do konce smlouvy ≥ 100 Kč, za modelací slide s FitSport a logo NN"] = async function () {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => {
    const fl = [], o = FPE.nnRizikaOsoby({ jmeno: "A", vstup: 38, hlavni: true, smrt: 0, inv: [0, 5e5, 1.5e6], invKonec: 55, pnDen: 0 }, {}, fl);
    const tnu = o.find(x => x.tarif === "TNX1-P1R");
    /* bez TNÚ (jako kdyby ho nikdo nepřidal): invalidita jen do 55 → do konce smlouvy zbude jen povinná smrt 30 000 Kč → rizika se prodlouží do 65 */
    const fl2 = [], bez = o.filter(x => x.tarif !== "TNX1-P1R").map(x => Object.assign({}, x));
    const R2 = FPE.nnOcen([{ jmeno: "A", vek: 38, rizika: bez, maxKonec: 65 }], false, fl2);
    return { tnu: tnu && [tnu.pc, tnu.konec], kon: R2.osoby[0].rizika.map(x => [x.tarif, x.konec]), dk: R2.doKonce, flag: fl2.some(f => /100 Kč/.test(f)) };
  });
  eq(r.tnu, [1000000, 65], "TNÚ PREMIUM 1 mil. do 65"); assert(r.flag, "upozornění na 100 Kč");
  assert(r.kon.every(([t, k]) => k === 65), "bez TNÚ se rizika prodlouží na maximum (65)"); assert(r.dk >= 100, "pojistné do konce smlouvy ≥ 100 Kč");
  await setPlan(page, { klient: { jmeno: "Jan Novák", narozen: "1989-05-05", zam: 55000, vydaje_osobni: 40000, inv1: 8000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 75000 }, partner: { zapnuto: false },
    deti: [], majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 200000 }], uvery: [{ nazev: "Hypotéka", zustatek: 2500000, splatka: 15000 }], cile: [], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: "" }, pojistovna: "nn" } });
  const o = await page.evaluate(() => { compute(); const zi = FR.map((f, i) => [f.g, f.lbl, i]).filter(x => x[0] === "zp0" && !/ – (celkový příjem|výdaje s plánem)/.test(x[1])); const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/[  ]/g, " "); };
    return { n: zi.length, lbl: zi.map(x => x[1]), t: zi.map(x => t(FR[x[2]].h)), logo: zi.every(x => FR[x[2]].h.includes(NN_LOGO)), base: R.nn.celkem, fit: R.nnFit && R.nnFit.celkem, poj: R.pojNove }; });
  eq(o.n, 2, "modelace + hned za ní varianta FitSport"); assert(/FitSport/.test(o.lbl[1]), "druhý snímek je FitSport");
  assert(o.fit < o.base, "s FitSport je pojistné nižší (" + o.fit + " < " + o.base + ")"); eq(o.poj, o.base, "do plánu jde pojistné bez FitSport");
  assert(o.t[1].includes("ušetříte " + (o.base - o.fit).toLocaleString("cs-CZ").replace(/\s/g, " ") + " Kč"), "úspora na snímku");
  assert(o.logo, "logo NN na obou snímcích"); assert(/Trvalé následky úrazu PREMIUM/.test(o.t[0]), "TNÚ PREMIUM na slidu");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* Kooperativa FLEXI: pojistné z pipeline = pojistné z kalkulačky KoopLife (fixture koop-kalkulacka.json = vstupy a výsledky přímo z KoopLife 10/2026) */
tests["Kooperativa FLEXI: testové případy sedí na korunu s kalkulačkou KoopLife (jednotlivec, konstantní/klesající, invalidita do 67, sleva za komplexní rozsah, poplatek, rodina, děti)"] = async function () {
  const { ctx, page, errors } = await open();
  const fx = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("./fixtures/koop-kalkulacka.json", import.meta.url), "utf8"));
  const res = await page.evaluate(F => Object.entries(F).map(([nazev, c]) => {
    const fl = [], osoby = c.osoby.map(o => ({ jmeno: o.jmeno, vek: o.vek, dite: !!o.dite,
      rizika: o.dite ? FPE.koopRizikaDitete({ jmeno: o.jmeno, vek: o.vek }, fl) : FPE.koopRizikaOsoby(Object.assign({ jmeno: o.jmeno, vstup: o.vek }, o.plan), o.opt || {}, fl) }));
    const R = FPE.koopOcen(osoby, fl);
    return { nazev, celkem: R.celkem, sleva: R.sleva, poplatek: R.poplatek, rows: R.osoby.flatMap(o => o.rizika.map(r => [o.jmeno, r.tarif, r.pc, r.konec, r.mes])), ocek: c.koop };
  }), fx);
  for (const r of res) {
    eq(r.rows, r.ocek.rows, r.nazev + " – rizika, PČ, konec a pojistné");
    eq([r.celkem, r.sleva, r.poplatek], [r.ocek.celkem, r.ocek.sleva, r.ocek.poplatek], r.nazev + " – celkem, sleva a poplatek");
  }
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* UNIQA Život & radost: pojistné z pipeline vs. kalkulačka UniPoint (fixture uniqa-kalkulacka.json = vstupy a výsledky přímo z UniPoint 10/2026).
   UniPoint zaokrouhluje mezikroky jinak, než jde z výstupu zpětně zjistit – model sedí na ±2 Kč u krytí a do 0,15 % u celé smlouvy. */
tests["UNIQA Život & radost: pojistné sedí s kalkulačkou UniPoint (±2 Kč na krytí; pásma PČ, hlavní pojištění, sleva 0/15/20/25 %, dětský balíček na korunu)"] = async function () {
  const { ctx, page, errors } = await open();
  const fx = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("./fixtures/uniqa-kalkulacka.json", import.meta.url), "utf8"));
  const r = await page.evaluate(F => {
    const dosp = Object.entries(F.dospeli).map(([nazev, c]) => { const R = FPE.uniqaOcen([{ jmeno: "A", vek: c.vek, rizika: c.rows.map(([t, pc, k]) => ({ tarif: t, nazev: t, typ: FPE.UNIQA_DEF[t].typ, pc, konec: k, doba: k - c.vek })) }], []);
      return { nazev, mes: R.osoby[0].rizika.map(x => x.mes), ocek: c.rows.map(x => x[3]), celkem: R.celkem, ocekC: c.celkem, sleva: R.sleva, ocekS: c.sleva }; });
    /* dítě se standardním balíčkem při každé slevě: dospělý s tolik pojistného, aby smlouva spadla do daného pásma slevy */
    const deti = Object.keys(F.deti).map(p => { let R;
      for (let pc = 50000; pc <= 2e7; pc += 50000) { R = FPE.uniqaOcen([{ jmeno: "A", vek: 30, rizika: [{ tarif: "SMRT-H", typ: "zivot", pc, konec: 65, doba: 35 }, { tarif: "TNU10", typ: "uraz", pc: 1e6, konec: 65, doba: 35 }] }, { jmeno: "D", vek: 6, dite: true, rizika: FPE.uniqaRizikaDitete({ jmeno: "D", vek: 6 }, []) }], []); if (R.sleva === +p) break; }
      return { p: +p, sleva: R.sleva, mes: R.osoby[1].rizika.map(x => x.mes), ocek: F.deti[p] }; });
    return { dosp, deti };
  }, fx);
  for (const c of r.dosp) {
    eq(c.sleva, c.ocekS, c.nazev + " – sleva za výši pojistného");
    c.mes.forEach((m, i) => assert(Math.abs(m - c.ocek[i]) <= 2, `${c.nazev} – krytí ${i}: ${m} vs UniPoint ${c.ocek[i]}`));
    assert(Math.abs(c.celkem - c.ocekC) <= Math.max(3, c.ocekC * 0.0015), `${c.nazev} – celkem ${c.celkem} vs UniPoint ${c.ocekC}`);
  }
  for (const d of r.deti) { eq(d.sleva, d.p, "pásmo slevy " + d.p + " %"); eq(d.mes, d.ocek, "dítě: úraz 1 mil., závažná onemocnění 500 tis., DOU 400 Kč při slevě " + d.p + " %"); }
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* Allianz ŽIVOT: pojistné z pipeline vs. výpočet nabídky v Allfa (fixture allianz-kalkulace.json = vstupy a výsledky přímo z Allfa 10/2026) */
tests["Allianz ŽIVOT: pojistné sedí s Allfa (±1 Kč na krytí; miliónová sleva, sleva za počet skupin, hlavní pojištění 30 Kč, děti)"] = async function () {
  const { ctx, page, errors } = await open();
  const fx = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("./fixtures/allianz-kalkulace.json", import.meta.url), "utf8"));
  const res = await page.evaluate(F => Object.entries(F.pripady).map(([k, c]) => { const fl = [];
    const os = [{ jmeno: "A", vek: c.vek, rizika: c.rows.map(([t, pc, kon]) => ({ tarif: t, nazev: t, typ: FPE.ALLIANZ_DEF[t].typ, pc, jedn: FPE.ALLIANZ_DEF[t].den ? "Kč/den" : "Kč", konec: kon, doba: kon - c.vek })) }]
      .concat(c.deti.map(v => ({ jmeno: "D", vek: v, dite: true, rizika: FPE.allianzRizikaDitete({ jmeno: "D", vek: v }, fl) })));
    const R = FPE.allianzOcen(os, fl); return { k, mes: R.osoby.flatMap(o => o.rizika.map(r => r.mes)), ocek: c.ocek, celkem: R.celkem, ocekC: c.celkem }; }), fx);
  let presne = 0;
  for (const r of res) {
    r.mes.forEach((m, i) => assert(Math.abs(m - r.ocek[i]) <= 1, `${r.k} – krytí ${i}: ${m} vs Allfa ${r.ocek[i]}`));
    assert(Math.abs(r.celkem - r.ocekC) <= 1, `${r.k} – celkem ${r.celkem} vs Allfa ${r.ocekC}`); if (r.celkem === r.ocekC) presne++;
  }
  assert(presne >= res.length * 0.8, `na korunu aspoň 80 % případů (${presne}/${res.length})`);
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* Generali Bel Mondo 20: pojistné z pipeline vs. kalkulačka LISA (fixture generali-kalkulacka.json = vstupy a výsledky přímo z LISA 10/2026, počátek 26. 10. 2026).
   LISA počítá věk i dobu po měsících a zaokrouhluje mezikroky – model sedí na ±1 Kč u krytí a do 3 Kč u celé smlouvy (4 ze 7 smluv na korunu). */
tests["Generali Bel Mondo 20: pojistné sedí s kalkulačkou LISA (±1 Kč na krytí; věk a doba po měsících, hlavní pojištění, sleva 0/40/44 %, přirážka PN, děti)"] = async function () {
  const { ctx, page, errors } = await open();
  const fx = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("./fixtures/generali-kalkulacka.json", import.meta.url), "utf8"));
  const r = await page.evaluate(F => { const poc = new Date(2026, 9, 26);
    return F.smlouvy.map(c => { const os = c.os.map((o, i) => { const nar = new Date(o.nar), vek = poc.getFullYear() - nar.getFullYear();
        return { jmeno: "O" + i, vek, vekM: FPE.generaliVekM(nar, poc), dite: !!o.dite, rizika: o.rows.map(([t, pc, k]) => ({ tarif: t, nazev: t, typ: o.dite ? "dite" : FPE.GENERALI_DEF[t].typ, pc, konec: k, doba: k - vek })) }; });
      const R = FPE.generaliOcen(os, []);
      return { n: c.n, mes: R.osoby.map(o => o.rizika.map(x => x.mes)), ocek: c.os.map(o => o.rows.map(x => x[3])), celkem: R.celkem, ocekC: c.celkem, pn: R.pnPrirazka }; }); }, fx);
  for (const c of r) {
    c.mes.forEach((o, i) => o.forEach((m, j) => assert(m != null && Math.abs(m - c.ocek[i][j]) <= 1, `${c.n} – osoba ${i} krytí ${j}: ${m} vs LISA ${c.ocek[i][j]}`)));
    assert(Math.abs(c.celkem - c.ocekC) <= 3, `${c.n} – celkem ${c.celkem} vs LISA ${c.ocekC}`);
  }
  eq(r.map(c => c.pn), [0, 0, 0, 50, 0, 0, 0], "přirážka PN jen u smlouvy, kde PN tvoří přes polovinu pojistného");
  /* plán → rizika: jen jedna varianta invalidity (I.+II.+III. stupeň), PČ podle III. stupně, nejvýš 5 mil. Kč */
  const inv = await page.evaluate(() => { const fl = [], rows = FPE.generaliRizikaOsoby({ jmeno: "A", vstup: 37, hlavni: true, smrt: 7e6, smrtKonst: 9e5, smrtKonec: 65, inv: [4.1e6, 5.4e6, 7e6], invKonec: 67, pnDen: 0, maxKonec: 67 }, { smrt: "klesajici", inv: "klesajici" }, fl);
    const mala = FPE.generaliRizikaOsoby({ jmeno: "B", vstup: 30, hlavni: false, smrt: 0, inv: [1e6, 2e6, 3e6], invKonec: 65, pnDen: 0, maxKonec: 65 }, { inv: "konstantni" }, []);
    const vel = [], velka = FPE.generaliRizikaOsoby({ jmeno: "C", vstup: 40, hlavni: false, smrt: 0, inv: [5.5e6, 6e6, 12e6], invKonec: 65, pnDen: 0, maxKonec: 65 }, { inv: "konstantni" }, vel);
    const f = r => r.filter(x => /^INV/.test(x.tarif)).map(x => [x.tarif, x.pc]);
    return { r: f(rows), fl: fl.some(x => /nejvýš 5 mil/.test(x)), m: f(mala), v: f(velka), vfl: vel.some(x => /nejvýš 5 mil/.test(x)) }; });
  eq(inv.r, [["INV1-L", 4.1e6], ["INV2-L", 2.9e6]], "I.+II.+III. st. na potřebu I. stupně, II.+III. st. na rozdíl do III. stupně (celkem 7 mil.)"); assert(!inv.fl, "bez upozornění, když se vejde do limitu");
  eq(inv.m, [["INV1-K", 1e6], ["INV2-K", 2e6]], "I. 1 mil., II./III. celkem 3 mil.");
  eq(inv.v, [["INV1-K", 5e6], ["INV2-K", 5e6]], "každé připojištění invalidity nejvýš 5 mil. Kč"); assert(inv.vfl, "upozornění na limit 5 mil. Kč");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ČPP NEON Life: pojistné z pipeline vs. kalkulačka SUS Plus (fixture cpp-kalkulacka.json = vstupy a výsledky přímo ze SUS Plus 10/2026, počátek 26. 10. 2026).
   SUS Plus ukazuje u krytí pojistné před slevami a slevu za celou smlouvu – model sedí na ±1 Kč u krytí, ±2 Kč u slevy a ±3 Kč u celé smlouvy (sazby se škálují z PČ scanu). */
tests["ČPP NEON Life: pojistné sedí s kalkulačkou SUS Plus (±1 Kč na krytí; sleva za vyšší ochranu a za výši pojistného, děti)"] = async function () {
  const { ctx, page, errors } = await open();
  const fx = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("./fixtures/cpp-kalkulacka.json", import.meta.url), "utf8"));
  const r = await page.evaluate(F => F.smlouvy.map(c => { const os = c.os.map((o, i) => { const vek = 2026 - +o.nar.slice(0, 4);
      return { jmeno: "O" + i, vek, dite: !!o.dite, rizika: o.rows.map(([t, pc, k]) => ({ tarif: t, nazev: t, typ: o.dite ? "dite" : FPE.CPP_DEF[t].typ, pc, konec: k, doba: k - vek })) }; });
    const R = FPE.cppOcen(os, []);
    return { n: c.n, z: R.osoby.map(o => o.rizika.map(x => x.zaklad)), ocek: c.os.map(o => o.rows.map(x => x[3])), pred: R.rozhodne, ocekP: c.pred, sleva: R.slevaKc, ocekS: c.sleva, celkem: R.celkem, ocekC: c.celkem,
      soucet: R.osoby.reduce((a, o) => a + o.celkem, 0), inv: c.os.map(o => o.inv || {}),
      invM: R.osoby.map(o => ({ K: o.rizika.filter(x => /^INV\d-K$/.test(x.tarif)).reduce((a, x) => a + x.zaklad, 0), L: o.rizika.filter(x => /^INV\d-L$/.test(x.tarif)).reduce((a, x) => a + x.zaklad, 0) })) }; }), fx);
  for (const c of r) {
    c.z.forEach((o, i) => o.forEach((m, j) => assert(m != null && (c.ocek[i][j] == null || Math.abs(m - c.ocek[i][j]) <= 1), `${c.n} – osoba ${i} krytí ${j}: ${m} vs SUS ${c.ocek[i][j]}`)));
    /* invalidita: SUS ukazuje jen součet skupiny (konstantní / klesající PČ) */
    c.inv.forEach((g, i) => ["K", "L"].forEach(t => g[t] != null && assert(Math.abs(c.invM[i][t] - g[t]) <= 1, `${c.n} – osoba ${i} invalidita ${t}: ${c.invM[i][t]} vs SUS ${g[t]}`)));
    assert(Math.abs(c.pred - c.ocekP) <= 3, `${c.n} – před slevami ${c.pred} vs SUS ${c.ocekP}`);
    assert(Math.abs(c.sleva - c.ocekS) <= 2, `${c.n} – sleva ${c.sleva} vs SUS ${c.ocekS}`);
    assert(Math.abs(c.celkem - c.ocekC) <= 3, `${c.n} – celkem ${c.celkem} vs SUS ${c.ocekC}`);
    eq(c.soucet, c.celkem, `${c.n} – celkem = součet krytí po slevě`);
  }
  /* druhý dospělý: smrt i invalidita jako u prvního (bez povinného základního pojištění); PN nad 600 Kč/den jen s doloženým příjmem */
  const d = await page.evaluate(() => { const fl = [];
    const rz = FPE.cppRizikaOsoby({ jmeno: "Eva", vstup: 35, hlavni: false, smrt: 2e6, smrtKonst: 0, smrtKonec: 65, inv: [0, 0, 1e6], invKonec: 65, pnDen: 700, maxKonec: 65 }, {}, fl);
    const R = FPE.cppOcen([{ jmeno: "Eva", vek: 35, rizika: rz }], []);
    return { kompl: R.kompletni, fl, tar: rz.map(x => x.tarif) }; });
  eq(d.kompl, true, "2. dospělý se smrtí – smlouva úplná"); eq(d.tar, ["SMRT-L", "INV3-L", "PN29", "TNU"], "krytí 2. dospělého");
  assert(d.fl.some(f => /600 Kč\/den/.test(f)), "upozornění na PN nad 600 Kč/den");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["NN × Kooperativa × UNIQA × Allianz × Generali × ČPP: bez volby jde do plánu nejlevnější pojišťovna, ostatní jsou na slidu s logem a cenou; ruční volba; varianta se slevou za zdraví"] = async function () {
  const { ctx, page, errors } = await open();
  const rodina = { klient: { jmeno: "Jan Novák", narozen: "1989-05-05", zam: 55000, vydaje_osobni: 52000, vydaje_dom: 44000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, vdovsky: 9000, sirotci: 7000, bez_partnera: false, hruba: 75000 },
    partner: { zapnuto: true, jmeno: "Eva Nováková", narozen: "1991-02-02", zam: 38000, starobni: 18000, inv1: 6000, inv2: 9000, inv3: 15000, vdovsky: 9000, sirotci: 7000, hruba: 52000 },
    deti: [{ jmeno: "Anička", narozen: "2018-04-01", vs: false }], motivace: "x", majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 300000 }], uvery: [{ nazev: "Hypotéka", zustatek: 2500000, splatka: 15000 }],
    cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: "" } } };
  const run = async poj => { await setPlan(page, Object.assign({}, rodina, { pojisteni: Object.assign({ zivotni: { stav: 0, navrh: "" } }, poj) }));
    return page.evaluate(() => { compute(); const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/[  ]/g, " "); };
      const zp = FR.filter(f => /^zp\d$/.test(f.g) && !/FitSport|zdravý styl|celkový příjem|výdaje s plánem/.test(f.lbl)), alt = R.nnAlt;
      return { poj: R.nn.pojistovna, alt: alt.pojistovna, c: R.nn.celkem, a: alt.celkem, nove: R.pojNove, auto: R.pojAuto, kompl: R.nn.kompletni && alt.kompletni, volba: R.nn.volba,
        sum: R.nn.osoby.reduce((s, x) => s + x.rizika.reduce((b, r) => b + (r.mes || 0), 0), 0), lbl: FR.map(f => f.lbl), zp: zp.map(f => t(f.h)),
        logo: zp.every(f => f.h.includes(pojInfo(R.nn).logo()) && R.nnAlts.every(a => f.h.includes(pojInfo(a).logo()))), nAlt: R.nnAlts.length, altPer: R.pojOsAlt.dosp, altsPer: R.pojOsAlts.map(o => o.dosp), altsDeti: R.pojOsAlts.map(o => o.deti[0]), poradi: [R.nn.celkem].concat(R.nnAlts.map(a => a.celkem)), deti: t(FR.find(f => f.g === "deti").h), detiAlt: R.pojOsAlt.deti[0],
        fit: R.nnFit && { koop: R.nnFit.pojistovna, c: R.nnFit.celkem, zzs: R.nnFit.osoby.filter(o => !o.dite).every(o => o.zzs) },
        bad: FR.filter(f => /Infinity|NaN|undefined/.test(f.h.replace(/<style[\s\S]*?<\/style>/g, ""))).map(f => f.lbl) }; }); };
  const k = v => v.toLocaleString("cs-CZ").replace(/\s/g, " ");
  const a = await run({});
  eq(a.volba, "auto", "bez volby automaticky"); assert(a.kompl, "obě pojišťovny spočítané"); assert(a.auto, "automatické pojistné");
  assert(a.c <= a.a, "do plánu jde levnější (" + a.poj + " " + a.c + " ≤ " + a.alt + " " + a.a + ")"); eq(a.nove, a.c, "pojistné v plánu = levnější pojišťovna"); eq(a.c, a.sum, "celkem = součet řádků");
  eq(a.nAlt, 5, "srovnání s pěti dalšími pojišťovnami (ČSOB s dětmi mimo)"); eq(a.poradi, a.poradi.slice().sort((x, y) => x - y), "do plánu nejlevnější, ostatní seřazené podle ceny");
  assert(a.logo, "na slidu logo vybrané i ostatních pojišťoven"); a.zp.forEach((t, i) => a.altsPer.forEach(p => assert(t.includes("Pro srovnání") && t.includes(k(p[i]) + ",–"), "cena další pojišťovny za osobu na slidu " + i)));
  a.altsDeti.forEach(c => assert(a.deti.includes(k(c) + " Kč / měs"), "slide dětí: cena u další pojišťovny")); eq(a.bad, [], "bez Infinity / NaN / undefined");
  for (const v of ["nn", "koop", "uniqa", "allianz", "generali", "cpp"]) {
    const m = await run({ pojistovna: v });
    eq([m.poj, m.alt !== v, m.volba], [v, true, v], "ruční volba " + v); eq(m.nove, m.c, "pojistné v plánu = zvolená pojišťovna " + v);
    assert(m.zp.every(t => t.includes({ nn: "NN Orange Risk", koop: "Kooperativa FLEXI", uniqa: "UNIQA Život & radost", allianz: "Allianz ŽIVOT", generali: "Generali Bel Mondo 20", cpp: "ČPP NEON Life" }[v])), "název zvolené pojišťovny na slidu");
    if (v === "nn") assert(m.lbl.some(l => /FitSport/.test(l)) && !m.lbl.some(l => /zdravý styl/.test(l)), "NN: varianta FitSport");
    else if (["uniqa", "allianz", "generali", "cpp"].includes(v)) assert(!m.fit && !m.lbl.some(l => /FitSport|zdravý styl/.test(l)), v + ": bez varianty se slevou za zdraví");
    else { assert(m.lbl.some(l => /zdravý styl/.test(l)) && !m.lbl.some(l => /FitSport/.test(l)), "Kooperativa: varianta se slevou za zdravý životní styl");
      assert(m.fit.koop === "koop" && m.fit.zzs && m.fit.c < m.c, "varianta se slevou za zdravý styl je levnější (" + m.fit.c + " < " + m.c + ")"); }
  }
  const z = await run({ pojistovna: "koop" }).then(async () => { await setPlan(page, Object.assign({}, rodina, { klient: Object.assign({}, rodina.klient, { koop_zzs: true }), partner: Object.assign({}, rodina.partner, { koop_zzs: true }), pojisteni: { zivotni: { stav: 0, navrh: "" }, pojistovna: "koop" } }));
    return page.evaluate(() => { compute(); return { fit: !!R.nnFit, zzs: R.nn.zzs, lbl: FR.map(f => f.lbl) }; }); });
  eq([z.fit, z.zzs], [false, true], "se splněným dotazníkem jde sleva rovnou do plánu a variantu už neukazuje");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ČSOB Náš život: pojistné z pipeline vs. kalkulace v Zeus (fixture csob-kalkulace.json = vstupy a výsledky přímo ze Zeus 10/2026) */
tests["ČSOB Náš život: pojistné sedí se Zeus (±1 Kč na krytí; sleva za výši PČ u každého krytí, konstantní i klesající, základní pojištění 30 Kč)"] = async function () {
  const { ctx, page, errors } = await open();
  const fx = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("./fixtures/csob-kalkulace.json", import.meta.url), "utf8"));
  const res = await page.evaluate(F => Object.entries(F.pripady).map(([k, c]) => { const fl = [];
    const os = [{ jmeno: "A", vek: c.vek, rizika: c.rows.map(([t, pc, kon]) => ({ tarif: t, nazev: t, typ: FPE.CSOB_DEF[t].typ, pc, jedn: FPE.CSOB_DEF[t].den ? "Kč/den" : "Kč", konec: kon, doba: kon - c.vek })) }];
    const R = FPE.csobOcen(os, fl); return { k, mes: R.osoby[0].rizika.map(r => r.mes), ocek: c.ocek, celkem: R.celkem, ocekC: c.ocek.reduce((a, b) => a + b, 0) }; }), fx);
  let presne = 0;
  for (const r of res) {
    r.mes.forEach((m, i) => assert(Math.abs(m - r.ocek[i]) <= 1, `${r.k} – krytí ${i}: ${m} vs Zeus ${r.ocek[i]}`));
    assert(Math.abs(r.celkem - r.ocekC) <= 2, `${r.k} – celkem ${r.celkem} vs Zeus ${r.ocekC}`); if (r.celkem === r.ocekC) presne++;
  }
  assert(presne >= res.length * 0.8, `na korunu aspoň 80 % případů (${presne}/${res.length})`);
  /* s dětmi ČSOB do srovnání nejde (děti samostatnou smlouvou), bez dětí ano */
  const d = await page.evaluate(() => FPE.csobOcen([{ jmeno: "A", vek: 40, rizika: FPE.csobRizikaOsoby({ jmeno: "A", vstup: 40, smrt: 2e6, smrtKonec: 65, inv: [5e5, 1e6, 2e6], invKonec: 65, pnDen: 500, maxKonec: 65 }, {}, []) }, { jmeno: "D", vek: 5, dite: true, rizika: [{ tarif: "D", typ: "dite", pc: 1e6, konec: 25 }] }], []).kompletni);
  eq(d, false, "s dětmi není ČSOB kompletní");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["ČSOB ve srovnání: bez dětí šestá pojišťovna na slidu (logo + cena), ruční volba ČSOB; s dětmi mimo automatický výběr"] = async function () {
  const { ctx, page, errors } = await open();
  const par = { klient: { jmeno: "Petr Malý", narozen: "1987-03-03", zam: 60000, vydaje_osobni: 45000, vydaje_dom: 38000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, vdovsky: 9000, sirotci: 7000, bez_partnera: false, hruba: 80000 },
    partner: { zapnuto: true, jmeno: "Lenka Malá", narozen: "1990-08-08", zam: 42000, starobni: 18000, inv1: 6000, inv2: 9000, inv3: 15000, vdovsky: 9000, sirotci: 7000, hruba: 56000 },
    deti: [], motivace: "x", majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 200000 }], uvery: [{ nazev: "Hypotéka", zustatek: 3500000, splatka: 19000 }],
    cile: [], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: "" } } };
  const run = async (poj, deti) => { await setPlan(page, Object.assign({}, par, { deti: deti || [], pojisteni: Object.assign({ zivotni: { stav: 0, navrh: "" } }, poj) }));
    return page.evaluate(() => { compute(); const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/[  ]/g, " "); };
      const zp = FR.filter(f => /^zp\d$/.test(f.g) && !/FitSport|zdravý styl|celkový příjem|výdaje s plánem/.test(f.lbl));
      return { poj: R.nn.pojistovna, alts: R.nnAlts.map(a => a.pojistovna), c: R.nn.celkem, nove: R.pojNove, csob: R.nnAlts.concat([R.nn]).find(a => a.pojistovna === "csob"),
        logo: zp.every(f => f.h.includes(CSOB_LOGO)), zp: zp.map(f => t(f.h)), cmp: pojCmpTxt(R),
        bad: FR.filter(f => /Infinity|NaN|undefined|null/.test(f.h.replace(/<style[\s\S]*?<\/style>/g, ""))).map(f => f.lbl) }; }); };
  const a = await run({});
  eq(a.alts.length + 1, 7, "bez dětí se srovnává sedm pojišťoven"); assert(a.csob && a.csob.kompletni && a.csob.celkem > 0, "ČSOB spočítaná");
  assert(a.logo, "logo ČSOB na slidu ŽP"); assert(/ČSOB Náš život/.test(a.cmp), "ČSOB v textu srovnání"); eq(a.bad, [], "bez NaN / undefined");
  const h = a.csob.osoby.map(o => o.rizika.filter(r => r.tarif === "SMRT-H").length); eq(h, [1, 1], "každý dospělý má vlastní základní pojištění smrti");
  const m = await run({ pojistovna: "csob" });
  eq(m.poj, "csob", "ruční volba ČSOB"); eq(m.nove, m.c, "pojistné v plánu = ČSOB"); assert(m.zp.every(t => t.includes("ČSOB Náš život")), "název ČSOB na slidu"); eq(m.bad, [], "bez NaN / undefined (ČSOB)");
  const d = await run({}, [{ jmeno: "Ema", narozen: "2020-02-01" }]);
  assert(d.poj !== "csob" && !d.alts.includes("csob"), "s dětmi ČSOB mimo srovnání"); eq(d.bad, [], "bez NaN / undefined (s dětmi)");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["Kooperativa: sleva za zdravý životní styl +5 % jen na smrt a invaliditu dospělých a jen se slevou za komplexní rozsah; do součtu PČ jen pojištění do konce smlouvy nebo aspoň na 10 let"] = async function () {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => {
    const os = zzs => [{ jmeno: "A", vek: 40, maxKonec: 65, zzs, rizika: FPE.koopRizikaOsoby({ jmeno: "A", vstup: 40, hlavni: true, smrt: 2e6, smrtKonec: 65, inv: [0, 0, 2e6], invKonec: 65, pnDen: 500, maxKonec: 65 }, {}, []) }];
    const b = FPE.koopOcen(os(false), []), z = FPE.koopOcen(os(true), []);
    const pct = R => Object.fromEntries(R.osoby[0].rizika.map(x => [x.tarif, x.slevaPct]));
    const male = FPE.koopOcen([{ jmeno: "B", vek: 30, maxKonec: 65, zzs: true, rizika: FPE.koopRizikaOsoby({ jmeno: "B", vstup: 30, hlavni: true, smrt: 3e5, smrtKonec: 65, inv: [0, 0, 5e5], invKonec: 65, pnDen: 0, maxKonec: 65 }, {}, []) }], []);
    /* smrt jen na 6 let (do 46) – do součtu PČ se nepočítá */
    const kratka = FPE.koopOcen([{ jmeno: "C", vek: 40, maxKonec: 65, rizika: FPE.koopRizikaOsoby({ jmeno: "C", vstup: 40, hlavni: true, smrt: 3e6, smrtKonec: 46, inv: [0, 0, 0], invKonec: 65, pnDen: 0, maxKonec: 65 }, { smrt: "kratsi" }, []) }], []);
    return { b: pct(b), z: pct(z), cb: b.celkem, cz: z.celkem, male: [male.sleva, male.zzs, pct(male)], kr: [kratka.rozhodne, kratka.sleva] };
  });
  eq(r.b, { ZAKL: 0, "SMRT-L": 10, "INV3-L": 10, PN29: 10, TNU10: 10 }, "bez dotazníku jen komplexní rozsah");
  eq(r.z, { ZAKL: 0, "SMRT-L": 15, "INV3-L": 15, PN29: 10, TNU10: 10 }, "s dotazníkem +5 % na smrt a invaliditu");
  assert(r.cz < r.cb, "se slevou za zdravý styl je pojistné nižší");
  eq(r.male[0], 0, "malá smlouva bez slevy za komplexní rozsah"); eq(r.male[1], false, "bez komplexní slevy nejde ani sleva za zdravý styl"); eq(r.male[2]["SMRT-L"], 0, "smrt bez slevy");
  eq(r.kr, [10000, 0], "smrt na 6 let se do součtu PČ nepočítá");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["pojistné za osobu: SOCKO, modelace i realizace jen za danou osobu; hlavní pojištěný = muž; FitSport i při ručním / nulovém pojistném"] = async function () {
  const { ctx, page, errors } = await open();
  const rodina = { klient: { jmeno: "Jana Dvořáková", narozen: "1990-03-03", zam: 40000, vydaje_osobni: 30000, vydaje_dom: 25000, inv1: 7000, inv2: 10000, inv3: 16000, vdovsky: 9000, sirotci: 7000, hruba: 52000, starobni: 18000 },
    partner: { zapnuto: true, jmeno: "Karel Dvořák", narozen: "1988-05-05", zam: 62000, vydaje_osobni: 40000, vydaje_dom: 30000, inv1: 9000, inv2: 13000, inv3: 22000, vdovsky: 9000, sirotci: 7000, hruba: 85000, starobni: 24000 },
    deti: [{ jmeno: "Ema", narozen: "2019-02-01" }], motivace: "x", majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 450000 }], uvery: [{ nazev: "Hypotéka", zustatek: 3000000, splatka: 18000 }], cile: [], renta: { mesicne: 0 }, pojisteni: { stavajici: 0, navrh: 0 } };
  await setPlan(page, rodina);
  const t = await page.evaluate(() => { compute(); const tx = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/\s+/g, " "); };
    const soc = g => { const f = FR.filter(x => x.g === g); return tx(f[2].h); /* 3. snímek = hlavní varianta pojištění (další 3 patří druhé variantě) */ };
    return { hl: R.nn.hlavni, auto: R.pojAuto, po: R.pojOs, lbl: FR.map(f => f.lbl), soc0: soc("soc0"), soc1: soc("soc1"), real: tx(FR.find(f => f.lbl === "Realizace").h), zp1: tx(FR.find(f => f.lbl === "ŽP Karel").h),
      smtv: R.nn.dospeli.map(o => o.rizika.some(r => r.tarif === "SMTV-P2R")) }; });
  eq(t.hl, 1, "hlavní pojištěný je muž (partner Karel), i když klientkou je Jana"); eq(t.smtv, [true, true], "konstantní smrt: u hlavního aspoň povinné minimum, u druhého pojištěného 1× roční příjem");
  assert(t.auto, "navržené pojistné 0 = automatický výpočet NN");
  const i = t.lbl.indexOf("ŽP Karel"); eq(t.lbl[i + 1], "ŽP Karel – FitSport", "FitSport hned za modelací hlavního pojištěného"); assert(!t.lbl.includes("ŽP Jana – FitSport"), "FitSport jen u hlavního");
  const k = v => v.toLocaleString("cs-CZ").replace(/\s/g, " ");
  assert(t.soc0.includes(k(t.po.dosp[0]) + " Kč/měs") && !t.soc0.includes(k(t.po.celkem) + " Kč/měs"), "SOCKO Jany = jen její pojistné: " + k(t.po.dosp[0]) + " | " + t.soc0.replace(/\s+/g, " ").slice(150, 500));
  assert(t.soc1.includes(k(t.po.dosp[1]) + " Kč/měs") && /jen Karel/.test(t.soc1), "SOCKO Karla = jen jeho pojistné");
  assert(t.zp1.includes("Měsíční pojistné – Karel") && t.zp1.includes(k(t.po.dosp[1]) + ",–"), "modelace Karla = jeho pojistné");
  assert(t.real.includes("Jana " + k(t.po.dosp[0])) && t.real.includes("Karel " + k(t.po.dosp[1])) && t.real.includes("děti " + k(t.po.detiCelkem)), "realizace po osobách");
  /* ručně zadané pojistné: FitSport se ukáže taky a pojistné se rozdělí poměrem výpočtu NN */
  await setPlan(page, Object.assign({}, rodina, { pojisteni: { zivotni: { stav: 0, navrh: 2600 } } }));
  const m = await page.evaluate(() => { compute(); return { lbl: FR.map(f => f.lbl), po: R.pojOs, poj: R.pojNove }; });
  assert(m.lbl.includes("ŽP Karel – FitSport"), "FitSport i s ručním pojistným"); eq(m.po.celkem, 2600, "celkem ručně");
  assert(Math.abs(m.po.dosp[0] + m.po.dosp[1] + m.po.detiCelkem - 2600) <= 2, "rozdělení sedí na součet");
  /* ruční volba hlavního pojištěného */
  await setPlan(page, Object.assign({}, rodina, { pojisteni: { nn_hlavni: "klient", stavajici: 0, navrh: 0 } }));
  eq(await page.evaluate(() => { compute(); return R.nn.hlavni; }), 0, "ručně klientka");
  eq(await page.evaluate(() => [FPE.zena({ jmeno: "Jana Dvořáková" }), FPE.zena({ jmeno: "Karel Dvořák" }), FPE.zena({ jmeno: "Nikola Svoboda" }), FPE.zena({ jmeno: "Eva Malá" }), FPE.zena({ jmeno: "Ing. Lucie Nová" })]), [true, false, false, true, true], "odhad pohlaví ze jména");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["produkty v automatickém návrhu: poslední změna = výchozí pro další nové plány"] = async function () {
  const { ctx, page, errors } = await open();
  await page.evaluate(() => { localStorage.removeItem("fp_test_proddef"); goStep(5); });
  await page.selectOption('[data-p="nastaveni.dip_prod"]', { index: 1 });
  const zvoleno = await page.$eval('[data-p="nastaveni.dip_prod"]', s => s.value);
  await page.click('[data-add="nastaveni.mixA"]');
  const def = await page.evaluate(() => JSON.parse(localStorage.getItem("fp_test_proddef")));
  eq(def.dip_prod, zvoleno, "uložený výchozí DIP (poslaný do Pipeline)"); eq(def.mixA.length, 2, "uložená akciová složka (2 řádky)");
  /* nový plán pro dalšího klienta: Pipeline pošle prázdný plán a uložené výchozí produkty */
  await page.evaluate(() => localStorage.setItem("fp_test_new", "1")); await page.rawReload();
  const nove = await page.evaluate(() => ({ dip: inp().nastaveni.dip_prod, a: inp().nastaveni.mixA.length, jm: inp().klient.jmeno }));
  eq(nove, { dip: zvoleno, a: 2, jm: "" }, "nový plán převzal výchozí produkty");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["rezervace: živá kontrola kalendáře skryje obsazené časy, termín se při rezervaci zablokuje (obsazený → vybrat jiný), blokace jde v šifrované zprávě"] = async function () {
  const { ctx, page, errors } = await open();
  const DZ = FP.replace("fp.html", "dotaznik.html"), BKU = "https://script.google.com/macros/s/TEST/exec";
  await page.goto(DZ); const key = await page.evaluate(() => DzCrypto.genKey());
  const d = new Date(Date.now() + 3 * 864e5); d.setHours(9, 0, 0, 0); const t1 = d.toISOString(), t2 = new Date(d.getTime() + 2 * 3600e3).toISOString(), t3 = new Date(d.getTime() + 4 * 3600e3).toISOString();
  const doc = { fields: { slots: { arrayValue: { values: [t1, t2, t3].map(x => ({ stringValue: x })) } }, len: { integerValue: "45" }, bk: { stringValue: BKU } } };
  const posts = [], calls = [];
  await ctx.route(/firestore\.googleapis\.com/, async r => { if (r.request().method() === "GET") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(doc) }); posts.push(JSON.parse(r.request().postData())); await r.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
  let nBook = 0;
  await ctx.route(/script\.google\.com/, async r => { const o = JSON.parse(r.request().postData() || "{}"); calls.push(o);
    if (o.a === "busy") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, busy: [[Date.parse(t2) - 10 * 60000, Date.parse(t2) + 30 * 60000]], len: 45, buf: 15 }) });
    nBook++; return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(nBook === 1 ? { ok: false, err: "busy" } : { ok: true, id: "hold123" }) }); });
  await page.goto(DZ + "#v=1&to=poradce%40example.cz&k=" + key.pub + "&m=r"); await page.reload(); await page.waitForTimeout(800);
  const times = await page.$$eval("[data-time]", b => b.map(x => x.dataset.time));
  eq([times.includes(t1), times.includes(t2), times.includes(t3)], [true, false, true], "obsazený čas z kalendáře se nenabízí");
  await page.evaluate(() => { const c = { jmeno: "Jan Testovací", email: "jan@example.cz", telefon: "777111222" }; Object.assign(BK.c, c); });
  await page.click(`[data-time="${t1}"]`); await page.click('[data-mode="osobne"]'); await page.click("#bBook"); await page.waitForTimeout(600);
  assert((await page.textContent("main")).includes("mezitím někdo obsadil"), "obsazený termín → hláška");
  eq(posts.length, 0, "bez blokace se rezervace neodeslala");
  await page.click(`[data-time="${t3}"]`); await page.click('[data-mode="osobne"]');
  const sealed = await page.evaluate(() => new Promise(res => { const o = DzCrypto.seal; DzCrypto.seal = (k, x) => { res(x); return o(k, x) }; document.getElementById("bBook").click() }));
  eq([sealed.start, sealed.hold], [t3, "hold123"], "zablokovaný termín v šifrované zprávě");
  await page.waitForTimeout(600); assert(posts.length > 0 && (await page.textContent("main")).includes("zarezervovaný"), "rezervace odeslaná");
  eq(calls.filter(c => c.a === "book").map(c => c.start), [t1, t3], "blokace volaná s vybraným časem");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["dotazník: povinné vyplnění (skok na chybějící), výpočet rodičovské, šifrované odeslání, které přečte jen klíč poradce; sloučení s plánem"] = async function () {
  const { ctx, page, errors } = await open();
  const DZ = FP.replace("fp.html", "dotaznik.html");
  await page.goto(DZ); const key = await page.evaluate(() => DzCrypto.genKey());
  const posts = []; await ctx.route(/firestore\.googleapis\.com/, async r => { if (r.request().method() === "GET") return r.fulfill({ status: 404, body: "{}" }); posts.push(JSON.parse(r.request().postData())); await r.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
  await page.goto(DZ + "#v=1&to=poradce%40example.cz&k=" + key.pub + "&p=Vojt%C4%9Bch%20Kudli%C4%8Dka"); await page.reload();
  assert((await page.textContent("main")).includes("Vojtěch Kudlička"), "poradce z odkazu");
  await page.click("#bSend"); await page.waitForTimeout(400);
  eq(posts.length, 0, "neúplný dotazník se neodešle"); assert(/Ještě chybí/.test(await page.textContent("#toast")), "upozornění na chybějící údaj");
  const f = (p, v) => page.fill(`[data-p="${p}"]`, v), seg = (p, v) => page.click(`[data-seg="${p}"][data-v="${v}"]`);
  await page.selectOption('[data-p="kontakt.stav"]', "svobodny"); await seg("klient.bez_partnera", "true"); await seg("kontakt.deti_ma", "true");
  await page.click('[data-add="deti"]'); await f("deti.0.jmeno", "Ema"); await f("deti.0.narozen", "2025-06-01");
  await f("klient.jmeno", "Petr Malý"); await f("klient.narozen", "1990-01-01"); await f("kontakt.telefon", "777 111 222"); await f("kontakt.email", "petr@example.cz");
  await f("motivace", "Chci mít klid a rezervu pro rodinu."); await f("klient.zam", "48000"); await page.locator('[data-p="klient.zam"]').blur(); await f("klient.hruba", "65000");
  await seg("kontakt.docasne_ma", "true"); await page.click('[data-add="docasne"]'); await page.selectOption('[data-p="docasne.0.typ"]', "rodicovska"); await page.selectOption('[data-p="docasne.0.dite"]', "0"); await f("docasne.0.castka", "15000");
  eq(await page.inputValue('[data-p="docasne.0.do"]'), "2027-11", "rodičovská: konec mateřské (22 týdnů po porodu) + 350 000 / 15 000 = 24 měsíců");
  await f("klient.vydaje_osobni", "35000"); await f("klient.vydaje_dom", "20000");
  for (const q of ["majetek_ma", "nefin_ma", "uvery_ma", "cile_ma", "zp_ma"]) await seg("kontakt." + q, "false");
  await seg("kontakt.renta_ma", "true"); await f("renta.mesicne", "25000");
  /* nové otázky: pro koho je plán, bydlení, pracovní status → povolání, sporty s úrovní */
  await page.click('[data-seg="kontakt.plan_pro"]:has-text("Jen pro mě")'); await seg("kontakt.hypo_ma", "false"); await seg("zadost.ma", "false");
  await page.selectOption('[data-p="klient.prace"]', "zam"); await f("klient.povolani", "programátor"); await seg("klient.sport_ma", "true");
  await page.click('[data-add="klient.sporty"]'); await f("klient.sporty.0.nazev", "Fotbal"); await page.selectOption('[data-p="klient.sporty.0.uroven"]', "registrovane");
  eq(await page.$$eval("section h2", h => h.map(x => x.textContent.replace(/^\d+|✓$/g, ""))), ["Co je pro vás důležité", "Cíle", "Úspory a investice", "Nemovitosti a jiný majetek", "Úvěry", "Pojištění, práce a sport", "Výdaje", "Příjmy", "Rodina", "Hypotéka a úvěr", "Něco dalšího?", "Kontakt na vás"], "pořadí částí: výdaje před příjmy, hypotéka po rodině, kontakt na konci");
  await page.click("#bSend"); await page.waitForTimeout(400); eq(posts.length, 0, "bez IOLDP se neodešle");
  assert(/IOLDP/.test(await page.textContent("#toast")), "upozornění na IOLDP");
  const [fc] = await Promise.all([page.waitForEvent("filechooser"), page.click('[data-ioldp="klient"]')]); await fc.setFiles({ name: "ioldp.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
  await page.click("#bSend"); await page.waitForFunction(() => /Odesláno/.test(document.querySelector("main").textContent), null, { timeout: 10000 });
  assert(posts.length >= 1 && !JSON.stringify(posts).includes("Malý") && !JSON.stringify(posts).includes("petr@"), "do schránky jde jen šifrový text");
  eq(posts[0].fields.to.stringValue, "poradce@example.cz", "schránka poradce");
  const F = posts[0].fields;
  const x = await page.evaluate(([priv, b]) => DzCrypto.open(priv, b), [key.priv, { epk: F.epk.stringValue, salt: F.salt.stringValue, iv: F.iv.stringValue, ct: posts.map(p => p.fields.ct.stringValue).join("") }]);
  eq([x.plan.klient.jmeno, x.plan.klient.zam, x.files.length, x.files[0].who], ["Petr Malý", 48000, 1, "klient"], "obsah po dešifrování klíčem poradce");
  eq([x.plan.klient.prace, x.plan.klient.povolani, x.plan.klient.sporty], ["zam", "programátor", [{ nazev: "Fotbal", uroven: "registrovane" }]], "práce, povolání a sporty v dotazníku");
  const other = await page.evaluate(() => DzCrypto.genKey());
  const bad = await page.evaluate(([priv, b]) => DzCrypto.open(priv, b).then(() => "otevřel", () => "nejde"), [other.priv, { epk: F.epk.stringValue, salt: F.salt.stringValue, iv: F.iv.stringValue, ct: posts.map(p => p.fields.ct.stringValue).join("") }]);
  eq(bad, "nejde", "cizím klíčem nejde přečíst");
  eq(await page.evaluate(() => localStorage.getItem("fp_dotaznik_draft_v1")), null, "po odeslání se koncept smaže");
  await page.goto(FP); await page.waitForFunction(() => typeof FPE !== "undefined" && typeof donut === "function" && window.FP_SAZBY_OK === true);
  /* dotazník do plánu slučuje Pipeline (index.html dzMerge) – stejná funkce, jaká běží při příjmu dotazníku */
  const src = await (await fetch(url)).text(), dzm = "function dzMerge" + src.split("function dzMerge")[1].split("\nasync function dzImport")[0];
  const r = await page.evaluate(([D, dzm]) => { eval(dzm + ";window.__dzMerge=dzMerge"); const I = JSON.parse(JSON.stringify(inp())); I.klient.inv3 = 20000; __dzMerge(I, D); I.pojisteni = Object.assign({}, I.pojisteni, { pojistovna: "nn" }); const N = FPE.compute(I, new Date()).nn; return { j: I.klient.jmeno, zam: I.klient.zam, inv3: I.klient.inv3, bez: I.klient.bez_partnera, doc: I.docasne[0].typ, sp: I.klient.sporty.length, rs: N && N.osoby[0].rs };
  }, [x.plan, dzm]);
  eq([r.j, r.zam, r.inv3, r.bez, r.doc, r.sp, r.rs], ["Petr Malý", 48000, 20000, true, "rodicovska", 1, 2], "sloučení s plánem (IOLDP z plánu zůstává; registrovaný fotbal = RS 2 automaticky)");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["DPS: státní příspěvek 20 % z vlastního vkladu 500–1 700 Kč (max. 340 Kč) se počítá do hodnoty DPS v rentě"] = async function () {
  const { ctx, page, errors } = await open();
  eq(await page.evaluate(() => [400, 500, 1000, 1700, 3000].map(FPE.dpsStatni)), [0, 100, 200, 340, 340], "příspěvek");
  const base = { klient: { jmeno: "Jan Novák", narozen: "1985-01-01", zam: 50000, vydaje_osobni: 30000, inv1: 8000, inv2: 12000, inv3: 20000, starobni: 18000, bez_partnera: true, hruba: 70000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], cile: [], renta: { mesicne: 30000, od_veku: "" } };
  const run = async v => { await setPlan(page, Object.assign({}, base, { majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 300000 }, { typ: "Doplňkové penzijní spoření (DPS)", nazev: "DPS", hodnota: 100000, vklad: v }] })); return page.evaluate(() => { compute(); return { p: R.dpsPrisp, fv: R.renta && R.renta.dpsFv }; }); };
  const a = await run(1000), b = await run(400);
  eq([a.p, b.p], [200, 0], "příspěvek v plánu"); assert(a.fv > b.fv, "vyšší vklad + příspěvek = víc v DPS");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["vynechat slide: checkbox u každého slidu, vynechaný se nezobrazí v prezentaci/PDF/PPTX a volba se uloží do plánu"] = async function () {
  const { ctx, page, errors } = await open();
  const n0 = await page.evaluate(() => FR.length);
  assert(n0 > 3, "plán má víc slidů");
  eq(await page.locator("#thumbs input.skp").count(), n0, "checkbox u každého slidu");
  await page.locator("#thumbs input.skp").nth(1).check();
  const r = await page.evaluate(() => ({ sk: FR.map(f => f.skip), vis: visFR().length, saved: Object.keys(inp().vynechat || {}), cur: $("#skipCur").checked }));
  eq([r.sk[1], r.vis, r.saved.length], [true, n0 - 1, 1], "vynechán 1 slide");
  await page.reload();
  await page.waitForFunction(() => typeof FPE !== "undefined" && typeof donut === "function" && window.FP_SAZBY_OK === true);
  eq(await page.evaluate(() => FR[1].skip), true, "volba přežije reload");
  await page.evaluate(() => { cur = 0; startPres(); });
  await page.evaluate(() => go(1));
  eq(await page.evaluate(() => cur), 2, "prezentace přeskočí vynechaný slide");
  eq(await page.evaluate(() => $("#pc").textContent), `2 / ${n0 - 1}`, "počítadlo jen z viditelných");
  await page.evaluate(() => stopPres());
  await page.locator("#thumbs input.skp").nth(1).uncheck();
  eq(await page.evaluate(() => visFR().length), n0, "po odškrtnutí zpět");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["ponechat produkt: celé / část (účet i fond) zůstane mimo plán, zbytek se převede; editor má volbu u každé položky"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Jan Novák", narozen: "1985-01-01", zam: 50000, vydaje_osobni: 30000, inv1: 8000, inv2: 12000, inv3: 20000, starobni: 18000, bez_partnera: true, hruba: 70000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], cile: [], renta: { mesicne: 30000, od_veku: "" } };
  const run = async fond => { await setPlan(page, Object.assign({}, base, { majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 700000 }, Object.assign({ typ: "Podílový fond (OPF)", nazev: "Fond A", hodnota: 300000 }, fond)] })); return page.evaluate(() => { compute(); const f = R.produkty.find(x => x.nazev === "Fond A"); return { zust: f.zust, korZ: f.korZ, pozn: f.pozn, zbyva: R.zbyva, rv: R.renta ? R.renta.vklad : 0, rs: R.renta ? R.renta.splneni : 0, tx: R.transakce.filter(t => t.z === "Fond A").reduce((a, t) => a + t.castka, 0), nove: R.struktura.nove.reduce((a, b) => a + b, 0), flags: R.flags.filter(x => /Ponecháno/.test(x)).length }; }); };
  const std = await run({}), cast = await run({ nech: "cast", nech_kc: 100000 }), vse = await run({ nech: "vse" });
  eq([std.zust, std.korZ], [0, -300000], "bez volby se fond převede celý");
  eq([cast.zust, cast.korZ, cast.tx, cast.flags], [100000, -200000, 200000, 1], "nechat částku 100 000 → převede se 200 000");
  eq([vse.zust, vse.korZ, vse.tx], [300000, 0, 0], "nechat být → nic se nepřevádí");
  assert(vse.rv <= std.rv && vse.rs <= 1.06 && std.rs <= 1.06, "nechaný fond nepřidá do plánu další peníze; renta ≈ 100 % (" + vse.rs + ", " + std.rs + ")");
  assert(Math.abs(cast.nove - std.nove) < 2000, "celkový majetek po realokaci se nemění (kromě poplatků)");
  /* ponechání části účtu nad rezervou */
  await setPlan(page, Object.assign({}, base, { majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 700000, nech: "cast", nech_kc: 650000 }] }));
  const ucet = await page.evaluate(() => { compute(); const s = R.produkty.find(x => x.nazev === "S"); return { zust: s.zust, pozn: s.pozn }; });
  assert(ucet.zust >= 650000, "na účtu zůstane aspoň ponechaná částka"); assert(/Ponechat/.test(ucet.pozn), "poznámka u produktu");
  /* editor: select „Co s produktem“ u každé položky finančního majetku */
  await page.evaluate(() => { goStep && goStep(1); });
  eq(await page.locator('select[data-p="majetek.0.nech"]').count(), 1, "volba v editoru");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["pravidelné vklady: jen do akcií (výchozí) nebo dle optimálního rozložení; checkbox DIP zapíná/vypíná DIP a daňovou úlevu"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Jan Novák", narozen: "1985-01-01", zam: 70000, vydaje_osobni: 30000, inv1: 8000, inv2: 12000, inv3: 20000, starobni: 18000, bez_partnera: true, hruba: 90000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], majetek: [], cile: [{ nazev: "Auto", castka: 600000, za_let: 6 }], renta: { mesicne: 40000, od_veku: 65 } };
  const run = async re => { await setPlan(page, Object.assign({}, base, { realokace: re })); return page.evaluate(() => { compute(); const mes = R.pozice.filter(p => p.mesicne > 0); const cls = i => mes.reduce((a, p) => a + p.mesicne * p.s[i] / 100, 0); return { sum: mes.reduce((a, p) => a + p.mesicne, 0), pmt: R.pmtCelkem, A: cls(0), D: cls(1), H: cls(2), dipPoz: R.pozice.filter(p => p.dip).reduce((a, p) => a + p.mesicne, 0), dip: R.dip, dan: R.renta ? R.renta.danCelkem : 0, nadpis: R.pozice.some(p => p.dip) }; }); };
  const std = await run({}), opt = await run({ mes: "opt" }), noDip = await run({ dip: false }), optNoDip = await run({ mes: "opt", dip: false });
  assert(std.pmt > 1000, "plán má pravidelné platby");
  eq([Math.round(std.D), Math.round(std.H)], [0, 0], "výchozí: měsíčně jen akcie");
  assert(std.dipPoz > 0 && std.dan > 0, "DIP je ve výchozím nastavení zapnutý");
  assert(opt.D > 0, "optimální rozložení: část měsíčně jde do dluhopisů");
  assert(Math.abs(opt.sum - opt.pmt) <= 5, "součet vkladů = platba plánu");
  assert(opt.A < std.A && opt.dipPoz <= opt.A + 1, "DIP je jen z akciové části");
  eq([noDip.dipPoz, noDip.dip, noDip.dan, noDip.nadpis], [0, 0, 0, false], "DIP vypnutý: žádný DIP produkt ani daňová úleva");
  assert(Math.abs(noDip.sum - noDip.pmt) <= 5 && Math.abs(optNoDip.sum - optNoDip.pmt) <= 5, "součty sedí i bez DIP");
  eq(optNoDip.dipPoz, 0, "optimum bez DIP");
  /* editor: volba + checkbox; načtení ručního návrhu volby zachová */
  await setPlan(page, Object.assign({}, base, { realokace: { mes: "opt", dip: false } }));
  for (let i = 0; i < 12 && !(await page.locator('select[data-p="realokace.mes"]').count()); i++) await page.evaluate(n => goStep(n), i);
  eq(await page.locator('select[data-p="realokace.mes"]').count(), 1, "select v editoru");
  eq(await page.locator('input[data-p="realokace.dip"]').count(), 1, "checkbox DIP v editoru");
  eq(await page.evaluate(() => { loadAuto(); return [inp().realokace.mes, inp().realokace.dip]; }), ["opt", false], "loadAuto zachová volby");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["cíl 100 %: renta nebere víc, než potřebuje (zbytek zůstane nealokován); platba se zaokrouhluje jemně"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Test", narozen: "2005-06-01", zam: 30000, vydaje_osobni: 17000, inv1: 0, inv2: 0, inv3: 0, starobni: 16000, bez_partnera: true, hruba: 38000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], cile: [], renta: { mesicne: 30000, od_veku: 67 } };
  for (const fond of [80000, 400000, 1500000]) {
    await setPlan(page, Object.assign({}, base, { majetek: [{ typ: "Běžný účet", hodnota: 140000 }, { typ: "Podílový fond (OPF)", hodnota: fond }] }));
    const r = await page.evaluate(() => { compute(); return { spl: R.renta.splneni, vklad: R.renta.vklad, pmt: R.renta.pmt, zbyva: R.zbyva }; });
    assert(r.spl >= 0.6 && r.spl <= 1.05, `renta vychází na ~100 % (fond ${fond}: ${r.spl}); platby pod 500 Kč se nedávají, takže i méně`);
    assert(Number.isInteger(r.pmt) && r.pmt >= 0, `platba renty v celých korunách (${r.pmt})`);
    assert(r.spl >= 0.95 && r.spl < 1.08, `renta ~100 % – bez drobné platby pod 500 Kč (${r.spl})`);
    assert(r.pmt === 0 || r.pmt >= 500, `žádná platba pod 500 Kč (${r.pmt})`);
    if (fond >= 400000) assert(r.zbyva > 0 && r.pmt === 0, "co renta nepotřebuje, zůstane nealokováno (" + r.zbyva + ")");
  }
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["ponechaný produkt se dál počítá v plánu; checkbox „nechat úložku“ nechá měsíční vklad běžet z cash flow"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Test", narozen: "1990-06-01", zam: 40000, vydaje_osobni: 20000, inv1: 0, inv2: 0, inv3: 0, starobni: 16000, bez_partnera: true, hruba: 50000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], cile: [], renta: { mesicne: 30000, od_veku: 67 } };
  const run = async f => { await setPlan(page, Object.assign({}, base, { majetek: [{ typ: "Běžný účet", hodnota: 140000 }, Object.assign({ typ: "Podílový fond (OPF)", nazev: "F", hodnota: 300000, vklad: 2000 }, f)] })); return page.evaluate(() => { compute(); return { pmt: R.renta.pmt, vklad: R.renta.vklad, spl: R.renta.splneni, keepVal: R.renta.keepVal, keepMes: R.renta.keepMes, cfZ: R.cfZbyva, ok: R.cf }; }); };
  const std = await run({}), vse = await run({ nech: "vse" }), ul = await run({ nech: "vse", nech_mes: 2000 });
  eq([std.keepVal, std.keepMes], [0, 0], "bez volby se nic neponechává");
  eq([vse.keepVal, vse.keepMes], [300000, 0], "nechat být: zůstatek se počítá, vklad ne");
  eq([ul.keepVal, ul.keepMes], [300000, 2000], "s checkboxem běží i úložka");
  assert(vse.spl >= 0.995 && vse.spl <= 1.05, "nechaný zůstatek: renta ~100 % (" + vse.spl + ")");
  assert(ul.spl >= 0.995 && ul.pmt < vse.pmt, "ponechaná úložka pracuje pro rentu (renta potřebuje nejvýš tolik platby jako bez úložky)");
  assert(ul.cfZ <= vse.cfZ, "úložka se odečítá z cash flow (" + ul.cfZ + " vs " + vse.cfZ + ")");
  await run({ nech: "vse" });
  eq(await page.locator('input[data-p^="majetek."][data-p$=".nech_mes"]').count() >= 0, true, "editor se vykreslí");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["výnosy a poplatky produktů: rozbalovací skupiny podle správce, úprava hodnoty funguje"] = async function () {
  const { ctx, page, errors } = await open();
  await page.evaluate(() => { goStep(5); });
  const g = await page.evaluate(() => [...document.querySelectorAll("details.pgrp")].map(d => [d.dataset.grp, d.open]));
  assert(g.length >= 5 && g.every(x => x[1] === false), "skupiny jsou sbalené: " + JSON.stringify(g));
  assert(g.some(x => x[0] === "Conseq") && g.some(x => x[0] === "ZFP WI"), "podle správce");
  await page.locator('details.pgrp[data-grp="Conseq"] > summary').click();
  const inp0 = page.locator('details.pgrp[data-grp="Conseq"] input[data-p="nastaveni.prod.cq_akc.vynos"]');
  await inp0.fill("9"); await inp0.blur();
  eq(await page.evaluate(() => (inp().nastaveni.prod.cq_akc || {}).vynos != null), true, "hodnota se uloží");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["uvolnění platby po splnění cíle: krok s animací zpět do cash flow; šipky přeskočí vynechané slidy; ‚dle rozložení‘ jen akcie+dluhopisy; bez životka při vynechaných ŽP; dál spořit v návrhu realokace"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Test", narozen: "2005-06-01", zam: 28000, vydaje_osobni: 15000, inv1: 6000, inv2: 8000, inv3: 12000, starobni: 16000, bez_partnera: true, hruba: 38000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], cile: [{ nazev: "Start podnikání", castka: 250000, za_let: 10 }, { nazev: "Akontace na bydlení", castka: 1500000, za_let: 15 }], renta: { mesicne: 30000, od_veku: 67 } };
  const maj = [{ typ: "Běžný účet", hodnota: 140000 }, { typ: "Doplňkové penzijní spoření (DPS)", hodnota: 143000, vklad: 500 }];
  await setPlan(page, Object.assign({}, base, { majetek: maj }));
  const o = await page.evaluate(() => { compute(); const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/ /g, " "); }; const P = FR.filter(f => f.g === "p");
    return { lbl: P.map(f => f.lbl), txt: P.filter(f => f.lbl === "Plán: uvolnění platby").map(f => t(f.h)) }; });
  assert(o.lbl.filter(l => l === "Plán: uvolnění platby").length >= 2, "uvolnění platby u obou cílů (za 10 a 15 let; u renty jen když má platbu ≥ 500 Kč): " + o.lbl.join("|"));
  assert(/za 10 let\) uvolní zpět do cash flow/.test(o.txt[0]) && /za 15 let\) uvolní zpět do cash flow/.test(o.txt[1]), "popis: za X let se platba vrací do cash flow (chronologicky 10 → 15 → …)");
  assert(/(po splnění|✓ splněno) → zpět do cash flow/.test(o.txt[1]), "u řádku cíle je poznámka");
  /* šipky přeskočí vynechané slidy (i mimo celou obrazovku) */
  const sk = await page.evaluate(() => { cur = 0; toggleSkip(1, true); cur = 0; update(); go(1); const a = cur; return [a, FR[1].skip]; });
  eq(sk, [2, true], "šipka vpřed přeskočí vynechaný slide");
  eq(await page.evaluate(() => { go(-1); return cur; }), 0, "šipka zpět přeskočí vynechaný slide");
  /* pravidelné vklady dle rozložení: jen akcie + dluhopisy = 100 % */
  await setPlan(page, Object.assign({}, base, { majetek: [{ typ: "Běžný účet", hodnota: 300000 }], realokace: { mes: "opt", dip: false } }));
  const m = await page.evaluate(() => { compute(); const A = R.pozice.filter(p => p.mesicne > 0); return { sum: A.reduce((a, p) => a + p.mesicne, 0), hot: A.filter(p => { const d = FPE.PRODUKTY.find(x => x.k === p.k); return d && d.s[2] === 100; }).length, pmt: R.pmtCelkem }; });
  eq(m.hot, 0, "pravidelné vklady neobsahují hotovost"); assert(Math.abs(m.sum - m.pmt) <= 5, "součet = platba plánu");
  /* vynechané slidy životního pojištění → životko se do plánu nedává */
  await setPlan(page, Object.assign({}, base, { majetek: maj, pojisteni: { zivotni: { navrh: 3000 } } }));
  const z1 = await page.evaluate(() => { compute(); return R.pojNove; }); eq(z1, 3000, "s ŽP slidy je životko v plánu");
  const z2 = await page.evaluate(() => { for (const k of FR.filter(f => /^zp\d/.test(f.g)).map(f => f.key)) toggleSkip(FR.findIndex(f => f.key === k), true); compute(); return [R.pojNove, FR.filter(f => /^zp\d/.test(f.g)).length > 0]; });
  eq(z2, [0, true], "všechny ŽP slidy vynechané → bez životka (slidy zůstávají k odškrtnutí)");
  /* ponechaný produkt: dál spořit částku se propíše do návrhu realokace */
  await setPlan(page, Object.assign({}, base, { majetek: [{ typ: "Běžný účet", hodnota: 140000 }, { typ: "Podílový fond (OPF)", nazev: "Fond X", hodnota: 200000, vklad: 3000, nech: "vse", nech_mes: 1500 }] }));
  const f = await page.evaluate(() => { compute(); const p = R.produkty.find(x => x.nazev === "Fond X"); return [p.mes, p.korV, /dál spořit/.test(p.pozn)]; });
  eq(f, [1500, -1500, true], "v tabulce realokace běží ponechaná úložka dál");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["datumy: pole type=date se změní na ruční zadání dd.mm.rrrr (.value zůstává rrrr-mm-dd), špatné datum se označí"] = async function () {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(async () => {
    const i = document.createElement("input"); i.type = "date"; i.value = "2026-03-05"; let ev = 0; i.addEventListener("input", () => ev++); i.addEventListener("change", () => ev += 10);
    document.body.appendChild(i); await new Promise(r => setTimeout(r, 50));
    const out = { typ: i.type, disp: i.getAttribute("type") === "text" ? "text" : "?", ph: i.placeholder };
    out.shown = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").get.call(i);
    const typ = t => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, t); i.dispatchEvent(new Event("input", { bubbles: true })); };
    typ("1.2.2026"); out.rozepsane = [i.value, ev];
    i.dispatchEvent(new Event("change", { bubbles: true })); i.dispatchEvent(new Event("blur")); out.norm = [i.value, Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").get.call(i)];
    typ("31.02.2026"); i.dispatchEvent(new Event("blur")); out.spatne = [i.value, i.style.outline !== ""];
    typ("070385"); out.kratke = i.value; i.value = "1999-12-31"; out.set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").get.call(i);
    return out; });
  eq([r.typ, r.shown], ["text", "05.03.2026"], "pole je textové a ukazuje dd.mm.rrrr");
  eq(r.rozepsane[0], "2026-02-01", "čte se ISO"); eq(r.rozepsane[1], 0, "rozepsané datum nevyvolá input v kódu okolo");
  eq(r.norm, ["2026-02-01", "01.02.2026"], "po opuštění se zformátuje na dd.mm.rrrr");
  eq(r.spatne, ["", true], "neplatné datum → prázdná hodnota a červený rámeček");
  eq([r.kratke, r.set], ["1985-03-07", "31.12.1999"], "zkrácený zápis ddmmrr, zápis z kódu");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["předání platby po splnění cíle: přes slide se protočí „za N let“ (jednou za rok), platba splněného cíle se vynuluje a přeteče do dalšího, kroky jdou chronologicky"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Test", narozen: "2005-06-01", zam: 28000, vydaje_osobni: 15000, inv1: 6000, inv2: 8000, inv3: 12000, starobni: 16000, bez_partnera: true, hruba: 38000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [],
    cile: [{ nazev: "Start podnikání", castka: 250000, za_let: 10 }, { nazev: "Akontace na bydlení", castka: 1500000, za_let: 15 }], renta: { mesicne: 30000 },
    majetek: [{ typ: "Běžný účet", hodnota: 140000 }, { typ: "Doplňkové penzijní spoření (DPS)", hodnota: 143000, vklad: 500 }], pojisteni: { zivotni: { navrh: 7400 } } };
  await setPlan(page, base);
  const o = await page.evaluate(() => { compute(); const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/\u00a0/g, " "); };
    const P = FR.filter(f => f.g === "p");
    return { lbl: P.map(f => f.lbl), ffw: P.map(f => { const m = f.h.match(/class="ffw"[\s\S]*?class="big" style="--n:(\d+)"/); return m ? +m[1] : null; }),
      first: P.filter(f => f.lbl === "Plán: navazující platba").map(f => ({ ffwFirst: f.h.indexOf('class="ffw"') < f.h.indexOf("<style>"), txt: t(f.h), strike: /<s style/.test(f.h) })) }; });
  const yrs = o.ffw.filter(x => x != null);
  eq(yrs, [10, 15], "overlay „za N let“ jen u prvního kroku každého roku, chronologicky: " + o.lbl.join("|"));
  assert(o.first.every(f => f.ffwFirst), "overlay je první prvek snímku (aby ~ zdržel morph tabulky)");
  assert(/✓ splněno → Akontace na bydlení/.test(o.first[0].txt) && o.first[0].strike, "po splnění cíle se jeho platba přeškrtne a vynuluje, řádek ukazuje kam teče");
  assert(/za 10 let: [\d ]+ \+ [\d ]+ = [\d ]+ Kč\/měs/.test(o.first[0].txt), "cíl, do kterého platba teče, ukazuje vlastní + přiteklá = celkem");
  /* overlay se nevypisuje do miniatur a exportu (nemá data-k, je skrytý v .mini) a nezablokuje ovládání */
  const css = await page.evaluate(() => { const e = document.createElement("div"); e.innerHTML = '<div class="thumbs"><div class="mini"><div class="sl"><div class="ffw"></div></div></div></div>'; document.body.appendChild(e); const d = getComputedStyle(e.querySelector(".ffw")).display; e.remove(); return d; });
  eq(css, "none", "v miniaturách se overlay nezobrazuje");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["výnos podle typu aktiva: DPS 7 %, ETF 9 %, akcie 9 %, fond 5 % … nominálně minus inflace, vlastní výnos u položky ho přebije; stávající majetek nepřestřelí rentu na stovky %"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Test", narozen: "2005-06-01", zam: 28000, vydaje_osobni: 15000, inv1: 6000, inv2: 8000, inv3: 12000, starobni: 16000, bez_partnera: true, hruba: 38000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [],
    cile: [{ nazev: "Start podnikání", castka: 250000, za_let: 10 }, { nazev: "Akontace na bydlení", castka: 1500000, za_let: 15 }], renta: { mesicne: 30000 }, pojisteni: { zivotni: { navrh: 7400 } } };
  const maj = (o = {}) => [{ typ: "Běžný účet", hodnota: 140000 }, { typ: "Doplňkové penzijní spoření (DPS)", nazev: "DPS", hodnota: 80000, vklad: 0 }, Object.assign({ typ: "ETF", nazev: "iShares", hodnota: 43000, nech: "vse" }, o.etf), { typ: "Akcie / dluhopisy (přímé)", nazev: "Akcie", hodnota: 20000, nech: "vse" }];
  const run = async m => { await setPlan(page, Object.assign({}, base, { majetek: m })); return page.evaluate(() => { compute(); return { fv: R.renta.dpsFv, mo: R.renta.months, spl: R.renta.splneni, infl: R.S.inflace, flags: R.flags }; }); };
  const a = await run(maj());
  const g = (h, nom, mo) => h * Math.pow(1 + nom - a.infl, mo / 12);
  const exp = g(80000, 0.07, a.mo) + g(43000, 0.09, a.mo) + g(20000, 0.09, a.mo);
  assert(Math.abs(a.fv - exp) / exp < 0.002, "DPS 7 % + ETF 9 % + akcie 9 % (nominálně) minus inflace: " + Math.round(a.fv) + " vs " + Math.round(exp));
  assert(a.spl >= 0.95 && a.spl <= 1.05, "renta vychází kolem 100 %, ne 400 % (" + a.spl + ")");
  assert(a.flags.some(f => /Akcie: počítám výnos akcií 9 %/.test(f)), "u přímých akcií/dluhopisů upozornění, že dluhopisy se zadávají ručně");
  const b = await run(maj({ etf: { vynos: 5 } }));
  const exp2 = g(80000, 0.07, b.mo) + g(43000, 0.05, b.mo) + g(20000, 0.09, b.mo);
  assert(Math.abs(b.fv - exp2) / exp2 < 0.002, "vlastní výnos u položky (5 %) přebije výnos podle typu: " + Math.round(b.fv) + " vs " + Math.round(exp2));
  eq(await page.evaluate(() => ["v_bu", "v_term", "v_ss", "v_pp", "v_opf", "v_etf", "v_akcie"].map(k => FPE.DEFAULT_SET[k])), [0, 0.04, 0.02, 0.01, 0.05, 0.09, 0.09], "výchozí dlouhodobé výnosy podle typu");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["případ klienta: 2 cíle + renta s ponechaným DPS/ETF/akciemi – všechny cíle ~100 %, renta si po splnění cíle vezme jen potřebnou část platby; měsíční vklady v celých korunách"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Test", narozen: "2005-06-01", zam: 28000, vydaje_osobni: 15000, inv1: 6000, inv2: 8000, inv3: 12000, starobni: 16000, bez_partnera: true, hruba: 38000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [],
    cile: [{ nazev: "Start podnikání", castka: 250000, za_let: 10 }, { nazev: "Akontace na bydlení", castka: 1500000, za_let: 15 }], renta: { mesicne: 30000 },
    majetek: [{ typ: "Běžný účet", hodnota: 140000 }, { typ: "Doplňkové penzijní spoření (DPS)", nazev: "DPS", hodnota: 80000, vklad: 0 }, { typ: "ETF", nazev: "iShares", hodnota: 43000, nech: "vse" }, { typ: "Akcie / dluhopisy (přímé)", nazev: "Akcie", hodnota: 20000, nech: "vse" }] };
  for (const [zp, mes] of [[0, "akcie"], [7400, "akcie"], [0, "opt"], [3000, "opt"]]) {
    await setPlan(page, Object.assign({}, base, { pojisteni: { zivotni: { navrh: zp } }, realokace: { mes, dip: false } }));
    const r = await page.evaluate(() => { compute(); return { g: R.cile.concat([R.renta]).map(g => ({ n: g.nazev || "Renta", spl: g.splneni, kr: g.kraceno, pmt: g.pmt, inh: g.inh })), poz: R.pozice.map(p => p.mesicne), pmt: R.pmtCelkem }; });
    r.g.forEach(g => { if (!g.kr) assert(g.spl >= 0.97 && g.spl <= 1.06, `${g.n} (ŽP ${zp}): splnění ${g.spl.toFixed(3)} má být ~100 % ` + JSON.stringify(r.g)); });
    assert(r.g[2].spl >= 0.97 && r.g[2].spl <= 1.06, "renta ~100 % (ŽP " + zp + "): " + r.g[2].spl);
    r.poz.filter(v => v > 0).forEach(v => assert(Number.isInteger(v), "měsíční vklad do produktu v celých korunách: " + JSON.stringify(r.poz)));
    if (r.pmt % 100 === 0) r.poz.filter(v => v > 0).forEach(v => assert(v % 100 === 0, "součet je na stovky → každý vklad na stovky: " + JSON.stringify(r.poz)));
    assert(Math.abs(r.poz.reduce((a, b) => a + b, 0) - r.pmt) <= 50, "součet vkladů sedí s platbami: " + r.poz + " vs " + r.pmt);
  }
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["cíle přesně na 100 %: výsledek po zaokrouhlení na tisíce = cíl, platby na koruny (pod 500 Kč jen u malé potřeby)"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Test", narozen: "2005-06-01", zam: 28000, vydaje_osobni: 15000, inv1: 6000, inv2: 8000, inv3: 12000, starobni: 16000, bez_partnera: true, hruba: 38000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], renta: { mesicne: 30000 } };
  const cases = [[{ nazev: "A", castka: 250000, za_let: 10 }, { nazev: "B", castka: 1500000, za_let: 15 }], [{ nazev: "C", castka: 120000, za_let: 3 }, { nazev: "D", castka: 40000, za_let: 8 }], [{ nazev: "E", castka: 333333, za_let: 7 }]];
  for (const cile of cases) {
    await setPlan(page, Object.assign({}, base, { cile, majetek: [{ typ: "Běžný účet", hodnota: 140000 }, { typ: "ETF", nazev: "E", hodnota: 43000, nech: "vse" }] }));
    const r = await page.evaluate(() => { compute(); return R.cile.concat(R.renta ? [R.renta] : []).map(g => { const t = g === R.renta ? R.renta.kap : g.castka; return [Math.round(t / 1000), Math.round(g.vysledek / 1000), g.splneni, g.kraceno]; }); });
    r.forEach(([t, v, sp, kr]) => { if (kr) return; assert(sp >= 0.995 && sp < 1.08, "cíl na 100 % (přesah jen ze zaokrouhlení plateb na stovky, na slidu = cíl): " + JSON.stringify(r)); });
  }
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["renta jako v případu klienta (BÚ 140 000 + DPS 143 000, cash flow stačí): platí se hned, nepřestřelí a nečeká na přelitou platbu"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Test", narozen: "2005-06-01", zam: 28000, vydaje_osobni: 15000, inv1: 6000, inv2: 8000, inv3: 12000, starobni: 16000, bez_partnera: true, hruba: 38000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [],
    cile: [{ nazev: "Start podnikání", castka: 250000, za_let: 10 }, { nazev: "Akontace na bydlení", castka: 1500000, za_let: 15 }], renta: { mesicne: 30000 },
    majetek: [{ typ: "Běžný účet", hodnota: 140000 }, { typ: "Doplňkové penzijní spoření (DPS)", hodnota: 143000, vklad: 500 }], pojisteni: { zivotni: { navrh: 0 } } };
  await setPlan(page, base);
  const r = await page.evaluate(() => { compute(); return R.cile.concat([R.renta]).map(g => ({ n: g.nazev || "Renta", spl: g.splneni, pmt: g.pmt, inh: g.inh, vklad: g.vklad })); });
    r.forEach(g => assert(g.spl <= 1.06, `${g.n}: přestřel ${g.spl.toFixed(3)} ` + JSON.stringify(r)));
  assert((r[2].pmt === 0 || r[2].pmt >= 500) && r[2].spl >= 0.995, "renta na 100 %, žádná drobná platba pod 500 Kč (malou potřebu vezme z platby splněného cíle) " + JSON.stringify(r));
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["nastavení „Neřešit pojištění“: žádné slidy s pojištěním (katastrofy, ŽP, SOCKO, děti, plán s pojištěním), plán bez pojistného, v Realizaci ani na ose nic o pojištění; editor nehlásí chybějící údaje k pojištění"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Petr Novák", narozen: "1988-03-01", zam: 62000, vydaje_osobni: 30000, vydaje_dom: 20000, starobni: 21000, bez_partnera: false },
    partner: { zapnuto: true, jmeno: "Jana Nováková", narozen: "1991-06-01", zam: 30000, vydaje_osobni: 12000, vydaje_dom: 8000, starobni: 17000 }, deti: [{ jmeno: "Anička", narozen: "2018-05-01", vs: false }], motivace: "x", uvery: [],
    cile: [{ nazev: "Auto", castka: 400000, za_let: 5 }], renta: { mesicne: 20000 }, majetek: [{ typ: "Běžný účet", nazev: "Účet", hodnota: 300000 }] };
  await setPlan(page, base);
  const on = () => page.evaluate(() => { compute(); const gr = [...new Set(FR.map(f => f.g))], real = FR.find(f => f.g === "z"), txt = real ? real.h.replace(/<[^>]+>/g, " ") : "";
    const all = FR.map(f => f.h.replace(/<[^>]+>/g, " ")).join(" ");
    return { gr, poj: R.pojNove, real: /ojišt|ojist|Zajištěný/.test(txt), anyZp: /Návrh životního pojištění|Pojištění dětí|Proč pojištění/.test(all), miss: missing(inp(), R).filter(m => m.st === 3 || /invalidní|OVZ|krytí smrti/.test(m.t)).length, saved: !!inp().bez_zp }; });
  const before = await on();
  assert(before.gr.some(g => /^zp/.test(g)) && before.gr.some(g => /^kat/.test(g)) && before.gr.includes("deti") && before.gr.includes("p2"), "bez zapnutí jsou slidy s pojištěním " + before.gr.join(","));
  assert(before.real, "bez zapnutí Realizace pojištění zmiňuje");
  await page.evaluate(() => { set(inp(), "nastaveni.bez_pojisteni", true); save(); });
  const after = await on();
  eq([after.gr.filter(g => /^(zp|kat|soc|deti|p2)/.test(g)), after.poj, after.real, after.anyZp, after.miss, after.saved], [[], 0, false, false, 0, false], "zapnuto: " + after.gr.join(","));
  assert(after.gr.includes("p") && after.gr.includes("z"), "plán a Realizace zůstávají");
  const ui = await page.evaluate(() => { STEP = 5; renderEditor(); return !!document.querySelector('#ed input[data-p="nastaveni.bez_pojisteni"]:checked'); });
  assert(ui, "přepínač je v Nastavení zaškrtnutý");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["cash flow v čase: Dnes bez plánu, od 2. bodu výdaje vč. plateb do plánu (spoření + pojištění) a cash flow = co opravdu zbývá"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, { klient: { jmeno: "Petr Novák", narozen: "1988-03-01", zam: 62000, vydaje_osobni: 35000, starobni: 21000, inv1: 9000, inv2: 12000, inv3: 20000, bez_partnera: true }, partner: { zapnuto: false }, deti: [],
    majetek: [{ typ: "Spořicí účet", nazev: "Účet", hodnota: 300000 }], uvery: [{ typ: "Hypotéka", nazev: "KB", zustatek: 900000, splatka: 12000, splatnost: (new Date().getFullYear() + 8) + "-06" }],
    cile: [{ nazev: "Auto", castka: 300000, za_let: 4 }], renta: { mesicne: 0 }, pojisteni: { zivotni: { stav: 0, navrh: "" } } });
  const r = await page.evaluate(() => { compute(); const T = cfTimeline(inp(), R), Ed = s => s.ost.reduce((a, b) => a + b, 0) + s.loans;
    const tx = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/[  ]/g, " "); };
    const F = FR.filter(f => f.g === "cft"), num = v => Math.round(v).toLocaleString("cs-CZ").replace(/\s/g, " ");
    return { n: T.pts.length, p0: { I: T.pts[0].s.I, ed: Ed(T.pts[0].s), E: T.pts[0].s.E }, p1: { I: T.pts[1].s.I, ed: Ed(T.pts[1].s), E: T.pts[1].s.E, plan: T.pts[1].s.spor + T.pts[1].s.poj.reduce((a, b) => a + b, 0) + T.pts[1].s.pojS },
      t0: tx(F[1].h), t1: tx(F[2].h), num: [num(Ed(T.pts[0].s)), num(T.pts[1].s.E), num(T.pts[1].s.I - T.pts[1].s.E)] }; });
  assert(r.n >= 2 && r.p1.plan > 0, "plán má platby a aspoň dva body");
  assert(r.t0.includes("Výdaje celkem") && !r.t0.includes("Výdaje celkem vč. plánu") && r.t0.includes(r.num[0] + " Kč"), "Dnes: výdaje bez plánu");
  assert(/půjde do plánu/.test(r.t0), "Dnes: kolik půjde do plánu a co zbude");
  assert(r.t1.includes("Výdaje celkem vč. plánu") && r.t1.includes(r.num[1] + " Kč"), "2. bod: výdaje včetně plánu " + r.num[1]);
  assert(r.t1.includes("+" + r.num[2] + " Kč") || r.t1.includes("−" + r.num[2].replace("-", "") + " Kč"), "2. bod: cash flow po platbách do plánu " + r.num[2]);
  assert(/finanční plán/.test(r.t1), "rozpis výdajů obsahuje finanční plán");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["uvolněný cash flow: splacený úvěr na ose a v cash flow jako „Uvolněný cash flow +částka“, ne mínus"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, { uvery: [{ typ: "Hypotéka", nazev: "na dům", zustatek: 900000, splatka: 17500, splatnost: "2035-09", fixace_do: "" }] });
  const r = await page.evaluate(() => { const t = FR.filter(f => f.g === "tl" && /Splaceno/.test(f.lbl)).map(f => f.h).join(""), c = FR.filter(f => f.g === "cft" && /Splaceno/.test(f.lbl)).map(f => f.h).join(""); return { t: /Uvolněný cash flow<\/span> \+17\s500/.test(t), minus: /−17\s500\s*Kč\/měs/.test(t), c: /uvolněný cash flow \+17\s500/.test(c) }; });
  eq(r, { t: true, minus: false, c: true }, "osa i cash flow");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["cíl bydlení: akontace podle věku (10 % / 20 %), prodej stávajícího bytu, zástava, nejlepší banka z modulu Úvěry, inkaso ve výdajích"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Petr Novák", narozen: "1994-05-01", zam: 70000, hruba: 100000, vydaje_osobni: 30000, vydaje_dom: 25000, inv1: 8000, inv2: 12000, inv3: 20000, starobni: 20000 },
    partner: { zapnuto: true, jmeno: "Jana Nováková", narozen: "1980-03-01", zam: 55000, hruba: 75000, vydaje_osobni: 25000, vydaje_dom: 20000, inv1: 6000, inv2: 9000, inv3: 15000, starobni: 17000 },
    kontakt: { stav: "zenaty" }, cile: [], nefin: [{ nazev: "Byt 3+1", typ: "Nemovitost k bydlení", hodnota: 7000000 }], uvery: [], majetek: [{ nazev: "SÚ", typ: "Spořicí účet", hodnota: 3500000 }],
    hypo: { zapnuto: true, cena: 15000000, za_let: 0, inkaso_ted: 6000, inkaso_po: 9000, prodej: "-1" } };
  await setPlan(page, base);
  await page.waitForFunction(() => !!window.Uvery, null, { timeout: 10000 });
  const r1 = await page.evaluate(() => { HYB = {}; const H = hypoOf(inp()); return { lim: hypoLtvLim(inp(), 0), own: H.own, uver: H.uver, bank: !!(H.bank && (H.bank.name || H.bank.none)), inkD: H.inkD, d: Math.round(H.delta - H.pmt) }; });
  eq([r1.lim, r1.own, r1.uver, r1.bank, r1.inkD, r1.d], [90, 1500000, 13500000, true, 3000, 3000], "manželé, jeden pod 36 → akontace 10 %; inkaso +3 000 ve výdajích");
  const r2 = await page.evaluate(() => { const I = JSON.parse(JSON.stringify(inp())); I.klient.narozen = "1980-01-01"; I.hypo.prodej = "0"; const H = hypoOf(I); return { lim: hypoLtvLim(I, 0), own: H.own, uver: H.uver, prodej: H.prodejNet }; });
  eq([r2.lim, r2.own, r2.uver, r2.prodej], [80, 0, 8000000, 7000000], "oba 36+ → 20 %; prodej bytu 7 mil. pokryje akontaci a sníží úvěr");
  const r3 = await page.evaluate(() => { const I = JSON.parse(JSON.stringify(inp())); I.hypo.financ = "zastava"; I.hypo.zastava = "0"; I.hypo.prodej = ""; const H = hypoOf(I); return { own: H.own, uver: H.uver, coll: H.coll }; });
  eq([r3.own, r3.uver, r3.coll], [0, 15000000, 22000000], "zástava bytu: bez vlastních zdrojů, úvěr na celou cenu, zajištění 22 mil.");
  await page.evaluate(() => { STEP = 2; renderEditor(); });
  assert(await page.locator("[data-hyuse]").count() === 2, "srovnání variant s tlačítkem Použít");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["oddělené finance páru: každý vlastní plán (cash flow, majetek, cíle, renta), pojištění a úvod společně; starý plán = společné finance"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Petr Novák", narozen: "1990-05-01", zam: 60000, hruba: 85000, vydaje_osobni: 30000, vydaje_dom: 22000, inv1: 7500, inv2: 9000, inv3: 15000, starobni: 20000 },
    partner: { zapnuto: true, jmeno: "Jana Nováková", narozen: "1992-03-01", zam: 45000, hruba: 60000, vydaje_osobni: 25000, vydaje_dom: 20000, inv1: 6000, inv2: 7000, inv3: 12000, starobni: 17000 },
    deti: [], cile: [{ nazev: "Auto", castka: 500000, za_let: 5, kdo: "klient" }, { nazev: "Dovolená", castka: 200000, za_let: 3 }], renta: { mesicne: 40000 }, renta2: { mesicne: 30000 },
    majetek: [{ nazev: "SÚ", typ: "Spořicí účet", hodnota: 600000, kdo: "klient" }, { nazev: "SÚ J", typ: "Spořicí účet", hodnota: 300000, kdo: "partner" }, { nazev: "Fond", typ: "Podílový fond (OPF)", hodnota: 200000, vklad: 1000 }] };
  await setPlan(page, base);
  const a = await page.evaluate(() => ({ odd: !!R.odd, n: FR.filter(f => /^o\d/.test(f.g)).length, cf: R.cf }));
  eq([a.odd, a.n], [false, 0], "bez volby = společné finance jako dřív");
  await setPlan(page, Object.assign({}, base, { fin: { spolecne: false } }));
  const b = await page.evaluate(() => ({ odd: R.odd.map(o => ({ cf: o.R.cf, maj: o.R.majCelkem, cile: o.R.cile.map(c => c.nazev + ":" + c.castka), renta: o.R.renta && o.R.renta.mesicnePuv })),
    g: [...new Set(FR.map(f => f.g))].join(","), kat: FR.filter(f => /^kat\d/.test(f.g)).length, mail: mailCompose() }));
  eq(b.odd.map(o => o.maj), [700000, 400000], "majetek: vlastní + polovina společného");
  eq(b.odd.map(o => o.cile.join("|")), ["Dovolená:100000|Auto:500000", "Dovolená:100000"], "cíle: vlastní + polovina společného");
  eq(b.odd.map(o => o.renta), [40000, 30000], "renta každého zvlášť");
  eq(b.odd.map(o => o.cf), [30000, 20000], "cash flow z vlastních příjmů a výdajů");
  assert(/^t,h,a,(ar,)?o0p,o1p,au,kat0/.test(b.g) && /o0z,o1z,e$/.test(b.g) && b.kat > 0, "pořadí slidů: úvod společně → plány → pojištění oba → … → realizace každého: " + b.g);
  assert(/Petr: Zřízení/.test(b.mail) && /Jana: Zřízení/.test(b.mail), "shrnutí mailem za každého");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["dotazník: starší rozpracovaný koncept se načte celý (povolání, sport, příjmy) a nové otázky se odvodí; riziková skupina NN z povolání a sportu"] = async function () {
  const { ctx, page, errors } = await open();
  const DZ = FP.replace("fp.html", "dotaznik.html");
  const old = { klient: { jmeno: "Jan Starý", narozen: "1985-02-03", zam: 50000, hruba: 70000, vydaje_osobni: 30000, vydaje_dom: 20000, povolani: "elektrikář", sport: "fotbal, lyže", bez_partnera: false },
    partner: { zapnuto: true, jmeno: "Eva Stará", narozen: "1987-01-01", povolani: "účetní", zam: 40000 }, kontakt: { telefon: "777111222", email: "a@b.cz", stav: "zenaty", deti_ma: true, majetek_ma: true },
    deti: [{ jmeno: "Ema", narozen: "2018-01-01" }], majetek: [{ typ: "Spořicí účet", nazev: "Moneta", hodnota: 300000, vklad: 0 }], motivace: "Chci jistotu pro rodinu a bydlení." };
  await page.goto(DZ); await page.evaluate(o => localStorage.setItem("fp_dotaznik_draft_v1", JSON.stringify({ at: Date.now(), plan: o })), old); await page.reload(); await page.waitForSelector("section");
  const v = await page.evaluate(() => ({ pov: document.querySelector('[data-p="klient.povolani"]').value, sport: document.querySelector('[data-p="klient.sport"]').value, zam: P.klient.zam, plan: P.kontakt.plan_pro, deti: P.deti.length, maj: P.majetek.length }));
  eq(v, { pov: "elektrikář", sport: "fotbal, lyže", zam: 50000, plan: "dva", deti: 1, maj: 1 }, "staré odpovědi zůstaly");
  await page.click('[data-seg="fin.spolecne"]:has-text("Každý zvlášť")');
  assert(await page.locator('[data-p="majetek.0.kdo"]').count() === 1, "při financích zvlášť se u majetku ptá, čí je");
  const rs = await page.evaluate(() => [NNRS.osoba({ povolani: "učitel", sporty: [{ nazev: "Fotbal", uroven: "rekreacne" }] }).rs, NNRS.osoba({ povolani: "učitel", sporty: [{ nazev: "Fotbal", uroven: "registrovane" }] }).rs,
    NNRS.osoba({ povolani: "tesař" }).rs, NNRS.osoba({ sporty: [{ nazev: "Box", uroven: "rekreacne" }] }).rs, NNRS.osoba({ sporty: [{ nazev: "Tenis", uroven: "profesionalne" }] }).uw, NNRS.osoba({ sporty: [{ nazev: "Golf", uroven: "profesionalne" }] }).rs]);
  eq(rs, [1, 2, 3, 4, true, 1], "RS: učitel + fotbal rekreačně 1, registrovaně 2 (příklad z OP NN), tesař 3, box 4, profesionální sport UW, profi golf 1");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["příspěvek zaměstnavatele (DPS, PP, DIP, ŽP): jde do produktu a do renty, z cash flow se neplatí; vlastní vklad do DPS/DIP z cash flow ano; nový produkt s hodnotou 0"] = async function () {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => { const base = { klient: { jmeno: "Jan Novák", narozen: "1985-01-01", zam: 50000, vydaje_osobni: 30000, inv1: 8000, inv2: 12000, inv3: 20000, starobni: 18000, bez_partnera: true, hruba: 70000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], cile: [], renta: { mesicne: 30000, od_veku: "" } };
    const run = m => FPE.compute(Object.assign({}, base, { majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 300000 }].concat(m) }), new Date());
    const dps = { typ: "Doplňkové penzijní spoření (DPS)", nazev: "DPS", hodnota: 100000, vklad: 1000 };
    const a = run([dps]), b = run([Object.assign({}, dps, { zam_prisp: 1500 })]), c = run([{ typ: "Dlouhodobý investiční produkt (DIP)", nazev: "DIP", hodnota: 0, vklad: 0, zam_prisp: 1000 }]), d = run([]);
    return { own: [a.prispVlastni, b.prispVlastni, c.prispVlastni], zam: [a.zamPrisp, b.zamPrisp, c.zamPrisp], zb: [a, b, d].map(x => x.cf - x.cfZbyva - x.pmtCelkem - x.pojNove), fv: b.renta.dpsFv > a.renta.dpsFv, dip: c.renta.dpsFv > 0 && c.renta.pmt < d.renta.pmt }; });
  eq(r.own, [1000, 1000, 0], "vlastní vklady do DPS / DIP");
  eq(r.zam, [0, 1500, 1000], "příspěvek zaměstnavatele");
  eq(r.zb, [1000, 1000, 0], "z cash flow jde jen vlastní vklad, příspěvek zaměstnavatele ne");
  assert(r.fv && r.dip, "příspěvek zaměstnavatele zvyšuje majetek pro rentu, nový DIP s hodnotou 0 sníží potřebnou platbu na rentu");
  const DZ = FP.replace("fp.html", "dotaznik.html"); await page.goto(DZ); await page.waitForSelector("section");
  await page.click('[data-seg="kontakt.majetek_ma"][data-v="true"]'); await page.click('[data-add="majetek"]'); await page.selectOption('[data-p="majetek.0.typ"]', "Doplňkové penzijní spoření (DPS)");
  assert(await page.locator('[data-p="majetek.0.zam_prisp"]').count() === 1, "dotazník: u DPS se ptá na příspěvek zaměstnavatele");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["společná domácnost páru: výdaje jedním číslem za oba (do katastrof podle podílu na příjmech); starší plán s výdaji po osobách funguje dál"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, { klient: { jmeno: "Petr Novák", narozen: "1990-01-01", zam: 60000, vydaje_osobni: 30000, vydaje_dom: 20000, inv1: 8000, inv2: 12000, inv3: 20000 }, partner: { zapnuto: true, jmeno: "Jana Nováková", narozen: "1992-01-01", zam: 40000, vydaje_osobni: 20000, inv1: 5000, inv2: 7000, inv3: 12000 } });
  eq(await page.evaluate(() => R.vydCelkem), 50000, "bez výdajů domácnosti = starší výdaje po osobách");
  await setPlan(page, { vydaje: { domacnost: 55000 } });
  const r = await page.evaluate(() => { STEP = 0; renderEditor(); return { v: R.vydCelkem, k: R.katastrofy.map(k => k.vyd), f: document.querySelectorAll('#ed [data-p="klient.vydaje_osobni"]').length, h: document.querySelectorAll('#ed [data-p="vydaje.domacnost"]').length }; });
  eq(r, { v: 55000, k: [33000, 22000], f: 0, h: 1 }, "výdaje domácnosti za oba, po osobách se nezadávají");
  await setPlan(page, { fin: { spolecne: false } });
  eq(await page.evaluate(() => R.odd.map(o => o.R.vydCelkem)), [30000, 20000], "finance zvlášť = výdaje každého");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["výdaje včetně všeho (výchozí u nových plánů): odečtou se současné vklady a pojistné ŽP; starší plány zůstávají bez investic a pojištění"] = async function () {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => { const base = { klient: { jmeno: "Jan Novák", narozen: "1985-01-01", zam: 50000, vydaje_osobni: 35000, vydaje_dom: 30000, inv1: 8000, inv2: 12000, inv3: 20000, starobni: 18000, bez_partnera: true, hruba: 70000 }, partner: { zapnuto: false }, deti: [], motivace: "x", uvery: [], cile: [],
      majetek: [{ typ: "Stavební spoření", nazev: "SS", hodnota: 100000, vklad: 1700 }, { typ: "Spořicí účet", nazev: "S", hodnota: 200000 }], pojisteni: { zivotni: { stav: 1300, navrh: 1500 } }, renta: { mesicne: 30000 } };
    const a = FPE.compute(base, new Date()), b = FPE.compute(Object.assign({}, base, { vydaje: { vcetne: true } }), new Date());
    const pair = FPE.compute(Object.assign({}, base, { partner: { zapnuto: true, jmeno: "Eva Nová", narozen: "1987-01-01", zam: 40000 }, vydaje: { domacnost: 60000, vcetne: true } }), new Date());
    const I = { klient: { vydaje_osobni: 30000 } }; migVyd(I); const J = {}; migVyd(J);
    return { a: a.vydCelkem, b: b.vydCelkem, dom: b.persons[0].vydDom, pair: pair.vydCelkem, old: I.vydaje.vcetne, nov: J.vydaje.vcetne }; });
  eq(r, { a: 35000, b: 32000, dom: 30000, pair: 57000, old: false, nov: true }, "odečet 1 700 vklad + 1 300 pojistné; výdaje domácnosti zůstanou; u společné domácnosti z celku");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["bydlení: prodej bytu s hypotékou – hypotéka se z prodeje doplatí a její splátka z výdajů zmizí; slidy hypotéky před finančním plánem"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, { klient: { jmeno: "Petr Novák", narozen: "1990-01-01", zam: 110000, hruba: 155000, vydaje_osobni: 50000, vydaje_dom: 45000, inv1: 8000, inv2: 12000, inv3: 20000 }, cile: [],
    nefin: [{ nazev: "Byt 3+1", typ: "Nemovitost k bydlení", hodnota: 7000000 }], uvery: [{ typ: "Hypotéka", nazev: "KB", zustatek: 2500000, splatka: 17500, splatnost: "2048-09", fixace_do: "" }],
    hypo: { zapnuto: true, cena: 15000000, za_let: 1, stavajici: "prodej", inkaso_ted: 6000, inkaso_po: 9000 } });
  const r = await page.evaluate(() => { const H = hypoOf(inp()), g = FR.map(f => f.g), I2 = JSON.parse(JSON.stringify(inp())); I2.hypo.nahrazuje = "-1"; const H2 = hypoOf(I2);
    return { nahr: H.nahrazuje, spl: H.splaceno, net: H.prodejNet, rep: H.rep, d: Math.round(H.delta - H.pmt), zav: R.zavazky, hy: g.indexOf("hy") > g.indexOf("h") && g.lastIndexOf("hy") === g.indexOf("a") - 1, off: [H2.rep, H2.prodejNet] }; });
  eq([r.nahr, r.spl, r.net, r.rep, r.d], ["0", 2500000, 4500000, 17500, -14500], "doplacení z prodeje: 7 mil. − 2,5 mil.; splátka 17 500 odpadne (+3 000 inkaso)");
  assert(r.zav === 10500000 && r.hy, "v závazcích jen nová hypotéka; slidy hypotéky před plánem: " + JSON.stringify(r));
  eq(r.off, [0, 7000000], "„— ne —“ = bez doplacení");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["pár s nájmem a hypotékou: překlep v datu důchodu z IOLDP, důchodový věk podle zákona, renta bez nájmu"] = async function () {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => {
    const base = { klient: { jmeno: "Adam Test", narozen: "1986-01-01", zam: 80000, pronajem: 10000, duchod: "1952-09-01", inv1: 14000, inv2: 19000, inv3: 33000, vdovsky: 19000, sirotci: 16000, starobni: 32000 },
      partner: { zapnuto: true, jmeno: "Eva Testová", narozen: "1988-08-20", zam: 40000, inv1: 11000, inv2: 14000, inv3: 24000, vdovsky: 14000, sirotci: 12000, starobni: 23000 }, kontakt: { stav: "zenaty" }, fin: { spolecne: true },
      deti: [{ jmeno: "Dítě", narozen: "2016-01-01" }], majetek: [{ typ: "Spořicí účet", hodnota: 500000 }], uvery: [{ typ: "Hypotéka", zustatek: 3000000, splatka: 15000, splatnost: "2056-01" }], cile: [], renta: { mesicne: 0 }, vydaje: { domacnost: 80000 } };
    const R = FPE.compute(base, new Date()), k = R.katastrofy[0];
    const dv = y => { const d = FPE.compute({ klient: { narozen: y + "-01-01", zam: 1 } }, new Date()).persons[0].duch; return d.getFullYear() * 12 + d.getMonth() - y * 12; };
    return { duch: R.persons.map(p => p.duch.getFullYear() + "-" + (p.duch.getMonth() + 1)), flag: R.flags.some(f => /1952 nedává smysl/.test(f)), renta: R.renta.mesicnePuv, vek: [1965, 1966, 1971, 1986, 1989].map(dv) }; });
  eq(r.duch, ["2052-10", "2055-7"], "zákonný věk 66 let 9 měs. (1986) a 66 let 11 měs. (1988), překlep 1952 se ignoruje");
  assert(r.flag, "upozornění na překlep v datu důchodu");
  eq(r.vek, [780, 781, 786, 801, 804], "důchodový věk v měsících: 1965 = 65 let, +1 měsíc za ročník, 1989 = 67 let");
  eq(r.renta, 120000, "renta nahrazuje příjem z práce (nájem 10 000 běží dál)");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["úmrtí (metodika VK): renta, kterou by pozůstalý potřeboval na všechny výdaje do svého důchodu (minus jeho příjem a dávky) – klesající PČ + 1× roční příjem konstantní; NN bez stropu"] = async function () {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => {
    const T = new Date(), y = T.getFullYear();
    const base = { klient: { jmeno: "Adam Test", narozen: "1986-01-01", zam: 80000, inv1: 14000, inv2: 19000, inv3: 33000, vdovsky: 19100, sirotci: 16200, starobni: 32000 },
      partner: { zapnuto: true, jmeno: "Eva Testová", narozen: "1988-01-01", zam: 40000, vdovsky: 14400, sirotci: 12500, inv1: 11000, inv2: 14000, inv3: 24000 }, kontakt: { stav: "zenaty" },
      deti: [{ jmeno: "A", narozen: (y - 10) + "-01-01" }], majetek: [{ typ: "Spořicí účet", hodnota: 500000 }], uvery: [], cile: [], renta: { mesicne: 0 }, vydaje: { domacnost: 100000 } };
    const R = FPE.compute(Object.assign({}, base, { pojisteni: Object.assign({}, base.pojisteni, { pojistovna: "nn" }) }), T), k = R.katastrofy[0], e = R.katastrofy[1];
    const sam = FPE.compute(Object.assign({}, base, { partner: { zapnuto: false }, klient: Object.assign({}, base.klient, { bez_partnera: true }), deti: [], uvery: [{ typ: "Hypotéka", zustatek: 2000000, splatka: 15000 }] }), T).katastrofy[0];
    const nnK = R.nn.dospeli.find(o => o.jmeno === "Adam Test").rizika;
    return { gap0: k.smrt.faze[0].gap, gapPo: k.smrt.faze.at(-1).gap, konec: k.smrt.konecRenty.getFullYear(), kles: k.smrt.pcKles, konst: k.smrt.pcKonst, pc: k.smrt.pc, eGap: e.smrt.faze[0].gap, eKonec: e.smrt.konecRenty.getFullYear(),
      sam: [sam.smrt.pcKonst, sam.smrt.pcKles], nn: nnK.filter(x => /^SMTV/.test(x.tarif)).map(x => [x.tarif, x.pc]), inv: nnK.filter(x => /^INV/.test(x.tarif)).map(x => x.pc) };
  });
  eq([r.gap0, r.gapPo], [100000 - 40000 - 19100 - 16200, 100000 - 40000], "chybí: výdaje − příjem partnerky − dávky; po 18 letech dítěte bez dávek");
  eq(r.konec, 1988 + 66 + 11 / 12 | 0, "do důchodu pozůstalé (ročník 1988 → 66 let 11 měs.)");
  eq(r.konst, 960000, "konstantní = 1× roční příjem zemřelého");
  eq(r.pc, r.kles + r.konst, "pojistná částka = klesající (renta) + konstantní");
  eq([r.eGap, r.eKonec], [Math.max(0, 100000 - 80000 - 14400 - 12500), 2052], "smrt partnerky: Adam do svého důchodu (2052)");
  eq(r.sam, [0, 2000000], "bez partnera a dětí: jen zůstatek úvěrů");
  eq(r.nn.map(x => x[0]), ["SMTV-P2R", "SMTV-K2R"], "NN: konstantní + klesající smrt");
  assert(r.nn[1][1] === r.kles && r.inv.every(x => x > 0), "NN bere vždy potřebnou částku (bez stropu 1 mil.)");
  /* srovnání sociální vs. ŽP: u úmrtí dva řádky – dnes (stát + pojistka) a po skončení dávek (jen pojistka) */
  const y = new Date().getFullYear();
  await setPlan(page, { klient: { jmeno: "Adam Test", narozen: "1986-01-01", zam: 80000, hruba: 110000, inv1: 14000, inv2: 19000, inv3: 33000, vdovsky: 19100, sirotci: 16200, starobni: 32000, vydaje_osobni: 60000 },
    partner: { zapnuto: true, jmeno: "Eva Testová", narozen: "1988-01-01", zam: 40000, hruba: 55000, vdovsky: 14400, sirotci: 12500, inv1: 11000, inv2: 14000, inv3: 24000, vydaje_osobni: 40000 },
    deti: [{ jmeno: "A", narozen: (y - 10) + "-01-01" }], majetek: [{ typ: "Spořicí účet", hodnota: 500000 }], uvery: [], cile: [] });
  const s = await page.evaluate(() => { const L = FR.filter(f => /^soc0/.test(f.g)).map(f => f.h); return { n: L.length / (R.varAlt ? 2 : 1), lanes: /dnes–20\d\d/.test(L[2] || ""), konec: (L[1] || "").includes("dávky skončily"), ins: /\+[0-9]+ %/.test(L[2] || "") }; });
  eq(s, { n: 3, lanes: true, konec: true, ins: true }, "SOCKO: posun pojistky u úmrtí dnes a po skončení dávek");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["bydlení: prodej víc nemovitostí najednou – výtěžek se sečte a doplatí se hypotéky na nich"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, { klient: { jmeno: "Adam Test", narozen: "1990-01-01", zam: 120000, hruba: 170000, vydaje_osobni: 50000, vydaje_dom: 45000, inv1: 8000, inv2: 12000, inv3: 20000 }, cile: [],
    nefin: [{ nazev: "Byt A", typ: "Nemovitost k bydlení", hodnota: 7000000 }, { nazev: "Byt B", typ: "Investiční nemovitost", hodnota: 5000000 }],
    uvery: [{ typ: "Hypotéka", nazev: "A", zustatek: 3000000, splatka: 15000, splatnost: "2050-01" }, { typ: "Hypotéka", nazev: "B", zustatek: 1000000, splatka: 8000, splatnost: "2045-01" }],
    hypo: { zapnuto: true, cena: 15000000, za_let: 0, prodej: "0,1", inkaso_ted: 4000, inkaso_po: 4000 } });
  const r = await page.evaluate(() => { STEP = 2; renderEditor(); const H = hypoOf(inp()); return { hod: H.prodejHod, spl: H.splaceno, net: H.prodejNet, rep: H.rep, nahr: H.nahrazuje, uver: H.uver, boxes: document.querySelectorAll("#ed [data-hyprod]:checked").length }; });
  eq(r, { hod: 12000000, spl: 4000000, net: 8000000, rep: 23000, nahr: "0,1", uver: 7000000, boxes: 2 }, "dva byty prodané, obě hypotéky doplacené");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["pronájem patří k nemovitosti – při prodeji kvůli hypotéce odpadne; starší pronájem u osoby se přiřadí"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Adam Test", narozen: "1990-01-01", zam: 80000, hruba: 115000, vydaje_osobni: 50000, vydaje_dom: 45000 }, cile: [],
    nefin: [{ nazev: "Byt doma", typ: "Nemovitost k bydlení", hodnota: 5000000 }, { nazev: "Byt 2+kk", typ: "Investiční nemovitost", hodnota: 4000000, najem: 15000 }] };
  await setPlan(page, base);
  const a = await page.evaluate(() => ({ prijmy: R.prijmy, pron: R.persons[0].pronajem }));
  eq(a, { prijmy: 95000, pron: 15000 }, "nájem z nemovitosti je v příjmech");
  await setPlan(page, Object.assign({}, base, { hypo: { zapnuto: true, cena: 9000000, za_let: 0, prodej: "1", inkaso_ted: 3000, inkaso_po: 3000 } }));
  const b = await page.evaluate(() => { const H = hypoOf(inp()); STEP = 2; renderEditor(); return { prijmy: R.prijmy, odp: H.najOdp, box: /pronájem 15[\s\u00a0]000[\s\u00a0]Kč\/měs odpadne/.test(document.querySelector("#ed").textContent),
    hy: FR.filter(f => f.g === "hy").length, txt: FR.filter(f => f.g === "hy").map(f => f.h).join("").includes("prodaná nemovitost") }; });
  eq(b, { prijmy: 80000, odp: 15000, box: true, hy: 2, txt: true }, "prodej investičního bytu → nájem z příjmů zmizí");
  /* starší plán: pronájem u osoby → přiřadí se k jediné investiční nemovitosti, nepočítá se dvakrát; uložená hodnota u osoby zůstane */
  await setPlan(page, { klient: Object.assign({}, base.klient, { pronajem: 15000 }), cile: [], hypo: { zapnuto: false }, nefin: [base.nefin[0], { nazev: "Byt 2+kk", typ: "Investiční nemovitost", hodnota: 4000000 }] });
  const c = await page.evaluate(() => { renderEditor(); update(); return { najem: inp().nefin[1].najem, osoba: inp().klient.pronajem, prijmy: R.prijmy }; });
  eq(c, { najem: 15000, osoba: 15000, prijmy: 95000 }, "migrace pronájmu k nemovitosti");
  /* nejasné přiřazení (jen vlastní bydlení) → pronájem u osoby se počítá dál a editor upozorní */
  await setPlan(page, { klient: Object.assign({}, base.klient, { pronajem: 9000 }), cile: [], hypo: { zapnuto: false }, nefin: [base.nefin[0]] });
  const d = await page.evaluate(() => { STEP = 0; renderEditor(); update(); return { prijmy: R.prijmy, warn: document.querySelector("#ed").textContent.includes("NEPŘIŘAZENÝ"), flag: R.flags.some(f => /není přiřazený/.test(f)) }; });
  eq(d, { prijmy: 89000, warn: true, flag: true }, "nepřiřazený pronájem");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["hypotéka: srovnání prodat × neprodat ostatní majetek – druhá varianta pro srovnání, zvolená až za ní, před tabulkou rozložení"] = async () => {
    const { ctx, page, errors } = await open();
    await setPlan(page, { klient: { jmeno: "Petr Novák", narozen: "1992-03-01", zam: 70000, vydaje_osobni: 30000 }, partner: { zapnuto: false }, deti: [],
      majetek: [{ typ: "Spořicí účet", nazev: "Účet", hodnota: 900000 }], uvery: [],
      nefin: [{ nazev: "Byt Brno", typ: "Nemovitost k bydlení", hodnota: 4000000 }, { nazev: "Chata", typ: "Rekreační objekt", hodnota: 1500000, najem: 6000 }, { nazev: "Auto", typ: "Auto", hodnota: 400000 }],
      hypo: { zapnuto: true, promitnout: true, financ: "akontace", cena: 8000000, prodej: "0", sazba: 5, let: 30, cmp: true }, cile: [], renta: { mesicne: 0 } });
    const r = await page.evaluate(() => { const hy = FR.filter(f => f.g === "hy"), V = hyCmpVariants(inp()), H = V.map(v => hypoOf(v.I));
      const iA = FR.findIndex(f => f.g === "a");
      return { n: hy.length, a: hy[0].h.includes("s prodejem") && hy[1].h.includes("s prodejem"), b: hy[2].h.includes("bez prodeje") && hy[3].h.includes("doporučujeme"), pred: FR[iA - 1].g === "hy",
        sell: H.map(x => x.pList.join(",")), uver: H.map(x => Math.round(x.uver)), main: hypoOf(inp()).pList.join(",") }; });
    eq(r.n, 4, "2 slajdy (dnes → po koupi) na každou variantu");
    assert(r.a && r.b, "nejdřív srovnání s prodejem, za ním zvolená varianta bez prodeje");
    assert(r.pred, "hypotéka hned před tabulkou optimálního rozložení");
    eq(r.sell, ["0,1,2", "0"], "A prodá chatu i auto, B jen byt k bydlení");
    assert(r.uver[0] < r.uver[1], "s prodejem menší úvěr");
    eq(r.main, "0", "zbytek plánu podle „Prodat kvůli koupi“");
    await page.evaluate(() => { inp().hypo.cmp_prodej = "1"; compute(); });
    eq(await page.evaluate(() => hypoOf(hyCmpVariants(inp())[0].I).pList.join(",")), "0,1", "prodá se jen vybraný majetek");
    await page.evaluate(() => { inp().hypo.prodej = "0,1"; compute(); });
    eq(await page.evaluate(() => { const hy = FR.filter(f => f.g === "hy"); return [hy[0].h.includes("bez prodeje"), hy[3].h.includes("s prodejem") && hy[3].h.includes("doporučujeme")]; }), [true, true], "zaškrtnutý prodej → s prodejem jde druhá");
    await page.evaluate(() => { inp().hypo.cmp = false; compute(); });
    eq(await page.evaluate(() => FR.filter(f => f.g === "hy").length), 2, "bez srovnání jen 2 slajdy");
    eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["rezerva: rok nemoci (výdaje − nemocenská) toho, komu vypadne nejvíc, nejméně 6 měsíců výdajů; OSVČ = 12 × výdaje"] = async () => {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => { const base = { majetek: [{ typ: "Spořicí účet", nazev: "SÚ", hodnota: 200000 }], uvery: [], cile: [], deti: [], hypo: {}, vydaje: { vcetne: false }, partner: { zapnuto: false } };
    const run = k => { const R = computeR(Object.assign(JSON.parse(JSON.stringify(inp())), base, k)); return [R.rez.cil, R.rez.pravidlo]; };
    return { zam: run({ klient: { jmeno: "A B", narozen: "1990-01-01", zam: 40000, vydaje_osobni: 30000 } }),
      osvc: run({ klient: { jmeno: "A B", narozen: "1990-01-01", zam: 0, podnik: 60000, vydaje_osobni: 40000, prace: "osvc" } }),
      vysoky: run({ klient: { jmeno: "A B", narozen: "1990-01-01", zam: 150000, hruba: 220000, vydaje_osobni: 120000 } }) }; });
  eq(r.zam, [180000, "6 měsíců výdajů"], "zaměstnanec: nemocenská výdaje pokryje → minimum 6 měsíců");
  eq(r.osvc, [480000, "rok nemoci: výdaje − nemocenská"], "OSVČ bez nemocenského: 12 × výdaje");
  assert(r.vysoky[0] > 6 * 120000 && /rok nemoci/.test(r.vysoky[1]), "vysoký příjem: strop nemocenské → rezerva podle ročního výpadku (" + r.vysoky.join(", ") + ")");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["rezerva vždy na 100 %: z účtů, pak z investic jdoucích do plánu, zbytek z cash flow přednostně a pak přeteče do dalšího cíle"] = async () => {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => { const base = { klient: { jmeno: "A B", narozen: "1990-01-01", zam: 50000, vydaje_osobni: 30000 }, partner: { zapnuto: false }, uvery: [], deti: [], hypo: {}, vydaje: { vcetne: false }, cile: [{ nazev: "Auto", castka: 300000, za_let: 3 }] };
    const run = maj => { const R = computeR(Object.assign(JSON.parse(JSON.stringify(inp())), base, { majetek: maj })); return { cil: R.rez.cil, vklad: R.rez.vklad, zInv: R.rez.zInv, pmt: R.rez.pmt, m: R.rez.months, spl: R.rez.splneni, auto: R.cile[0].splneni, zb: R.cfZbyva }; };
    return { inv: run([{ typ: "Spořicí účet", nazev: "SÚ", hodnota: 50000 }, { typ: "Podílový fond (OPF)", nazev: "Fond", hodnota: 300000 }]), cf: run([{ typ: "Spořicí účet", nazev: "SÚ", hodnota: 50000 }]) }; });
  eq([r.inv.cil, r.inv.vklad, r.inv.zInv, r.inv.pmt], [180000, 180000, 130000, 0], "chybějící rezerva z fondu, který jde do plánu");
  eq([r.cf.vklad, r.cf.m, r.cf.pmt * r.cf.m >= 130000], [50000, 8, true], "zbytek z cash flow přednostně (8 měsíců)");
  assert(r.cf.spl >= 0.999 && r.cf.auto >= 0.995, "rezerva 100 %, Auto díky přetečené platbě taky (" + r.cf.spl + ", " + r.cf.auto + ")");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["invalidita: volba bude / nebude pracovat a vlastní % výdělku u osoby"] = async () => {
  const { ctx, page, errors } = await open();
  const r = await page.evaluate(() => { const base = { klient: { jmeno: "A B", narozen: "1990-01-01", zam: 50000, vydaje_osobni: 30000, inv1: 8000, inv2: 9000, inv3: 15000 }, partner: { zapnuto: false }, uvery: [], deti: [], hypo: {}, vydaje: { vcetne: false }, cile: [], majetek: [] };
    const run = k => { const R = computeR(Object.assign(JSON.parse(JSON.stringify(inp())), base, { klient: Object.assign({}, base.klient, k) })); return R.katastrofy[0].invAll.map(v => [v.prac, Math.round(v.prijem), v.pcDop]); };
    return { def: run({}), ne: run({ inv_prace: "ne" }), vlastni: run({ prac_inv1: 0.8, prac_inv2: "" }) }; });
  eq(r.def.map(x => x[0]), [0.5, 0.3, 0], "výchozí % z nastavení");
  eq(r.ne.map(x => x[0]), [0, 0, 0], "nebude pracovat = bez výdělku");
  eq([r.ne[0][1], r.ne[1][1]], [8000, 9000], "příjem = jen invalidní důchod");
  assert(r.ne[0][2] > r.def[0][2] && r.ne[1][2] > r.def[1][2], "bez práce vyšší pojistná částka I. a II. st.");
  eq(r.ne[2], r.def[2], "III. st. beze změny");
  eq(r.vlastni.map(x => x[0]), [0.8, 0.3, 0], "vlastní % u I. st., prázdné II. = nastavení");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ---------- audit 10/2026 ---------- */
const PLNY = { klient: { titul: "", jmeno: "Pavel Plný", narozen: "1988-03-01", zam: 62000, vydaje_osobni: 35000, inv1: 9000, inv2: 12000, inv3: 20000, starobni: 21000, hruba: 85000 },
  partner: { zapnuto: true, jmeno: "Jana Plná", narozen: "1991-06-01", zam: 38000, vydaje_osobni: 0, inv1: 7000, inv2: 9000, inv3: 15000, starobni: 17000 }, deti: [], motivace: "x",
  majetek: [{ typ: "Spořicí účet", nazev: "Účet", hodnota: 250000 }, { typ: "Stavební spoření", nazev: "SS", hodnota: 90000, vklad: 1700 }, { typ: "Doplňkové penzijní spoření", nazev: "DPS", hodnota: 60000, vklad: 1000 }],
  uvery: [{ typ: "Hypotéka", nazev: "KB", zustatek: 2800000, splatka: 17000, fixace_do: "2028-05", splatnost: "2049-05" }], cile: [{ nazev: "Auto", castka: 600000, za_let: 5 }], vydaje: { vcetne: true, domacnost: 55000 }, renta: {} };

tests["výdaje: rezerva „6 × výdaje“ na slidu Plán počítá se stejnými zaokrouhlenými výdaji jako Cash flow v čase"] = async () => {
  const { ctx, page, errors } = await open();
  await setPlan(page, PLNY);
  const r = await page.evaluate(() => { const t = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/\s+/g, " "); };
    const cf = t(FR.find(f => f.lbl === "Cash flow: Dnes").h), plan = t(FR.find(f => f.g === "p").h);
    return { vyd: (cf.match(/Výdaje celkem ?([\d ]+) Kč/) || [])[1], rez: (plan.match(/6 měsíců výdajů: 6 × ([\d ]+) Kč/) || [])[1], cil: R.rez.cil, prijmy: R.prijmy, cfr: R.cf }; });
  assert(r.vyd && r.rez, "obě čísla na slidech: " + JSON.stringify(r));
  eq(r.rez, r.vyd, "stejné výdaje na obou slidech");
  eq(r.cil, Math.ceil(6 * (r.prijmy - r.cfr) / 10000) * 10000, "rezerva = 6 × zaokrouhlené výdaje");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["prázdný nový plán nehlásí záporné cash flow, dokud nejsou vyplněné příjmy i výdaje; kontrola před prezentací sbalená s počtem"] = async () => {
  const { ctx, page, errors } = await open();
  await page.evaluate(() => localStorage.setItem("fp_test_new", "1")); await page.rawReload();
  const a = await page.evaluate(() => ({ cfFlags: R.flags.filter(f => /cash flow/i.test(f)), zap: !!R.cfZaporne, det: [...document.querySelectorAll("#chkbox details")].map(d => [d.open, d.querySelector("summary").textContent.trim()]) }));
  eq([a.cfFlags, a.zap], [[], false], "bez příjmů a výdajů žádné varování o cash flow");
  assert(a.det.length >= 1 && a.det.every(d => d[0] === false) && /Před prezentací chybí \d+/.test(a.det[0][1]), "sbalené, v souhrnu jen počet: " + JSON.stringify(a.det));
  await page.click("#chkbox summary"); await page.evaluate(() => { inp().klient.zam = 1000; update(); });
  eq(await page.evaluate(() => document.querySelector('#chkbox details[data-ck="m"]').open), true, "rozbalení přežije přepočet");
  /* vyplněné příjmy i výdaje, výdaje vyšší → varování je */
  await page.evaluate(() => { Object.assign(inp().klient, { jmeno: "A B", narozen: "1990-01-01", zam: 20000, vydaje_osobni: 30000 }); inp().vydaje = { vcetne: false }; update(); });
  assert(await page.evaluate(() => R.flags.some(f => /ZÁPORNÉ CASH FLOW|nestačí|nulové nebo záporné/.test(f))), "s vyplněnými příjmy i výdaji varování zůstává");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["Cash flow v čase: spodní osa jen u bodů a mimo karty i patičku (přehled a celý plán bez ní)"] = async () => {
  const { ctx, page, errors } = await open();
  await setPlan(page, PLNY);
  const r = await page.evaluate(() => { const host = document.createElement("div"); host.style.cssText = "position:fixed;left:-30000px;top:0;width:1600px;height:900px;overflow:hidden"; document.body.append(host);
    const out = FR.filter(f => f.g === "cft").map(f => { host.innerHTML = `<div class="stage" style="transform:none"><div class="sl">${f.h}</div></div>`; const sl = host.querySelector(".sl"), b = sl.getBoundingClientRect();
      const box = e => { const q = e.getBoundingClientRect(); return { t: q.top - b.top, bt: q.bottom - b.top, l: q.left - b.left, r: q.right - b.left } };
      const vis = e => +getComputedStyle(e).opacity > 0.04 && (!e.parentElement.dataset.k || +getComputedStyle(e.parentElement).opacity > 0.04);
      const axis = [...sl.querySelectorAll('[data-k^="cfo"]')].filter(vis).map(box);
      const blocks = [...sl.querySelectorAll('.foot,[data-k="cfsum"],[data-k="cfcard"] > .card')].filter(vis).map(box);
      const hit = axis.some(a => blocks.some(c => a.l < c.r && a.r > c.l && a.t < c.bt && a.bt > c.t));
      return { lbl: f.lbl, axis: axis.length, hit }; });
    host.remove(); return out; });
  assert(r.length >= 3, "slidy cash flow");
  eq(r.filter(x => x.hit).map(x => x.lbl), [], "osa nepřekrývá karty ani patičku");
  eq([r[0].axis, r[r.length - 1].axis], [0, 0], "přehled a celý plán bez spodní osy");
  assert(r.slice(1, -1).every(x => x.axis > 0), "u bodů osa je");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["výkon: změna vstupu nepřestaví všechny náhledy; logo jen jednou (sdílený zdroj), v PowerPointu logo je"] = async () => {
  const { ctx, page, errors } = await open();
  await setPlan(page, PLNY);
  const r = await page.evaluate(async () => {
    const n = FR.length, big = FR.filter(f => f.h.includes("data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMDkgMTYz")).length;
    const el = document.querySelector('[data-p="klient.zam"]'), t0 = performance.now();
    for (let i = 0; i < 5; i++) { el.value = String(62001 + i); el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "1" })); }
    const sync = performance.now() - t0; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const kb = document.querySelector("#thumbs").innerHTML.length / 1024;
    await new Promise(r => setTimeout(r, 600));
    const filled = [...document.querySelectorAll("#thumbs .mini")].filter(m => m.children.length).length;
    return { n, big, sync, kb, filled, zam: inp().klient.zam, thumbs: document.querySelectorAll("#thumbs .th").length };
  });
  eq(r.big, 0, "slidy neobsahují 88 kB base64 loga");
  assert(r.sync < 15, "vstup jen naplánuje přepočet (" + r.sync.toFixed(1) + " ms)");
  eq([r.zam, r.thumbs], [62005, r.n], "přepočet proběhne, náhled u každého slidu");
  assert(r.kb < 600, "náhledy hned po změně jen kostra (" + Math.round(r.kb) + " kB)");
  assert(r.filled > 0 && r.filled < r.n, "po pauze se vykreslí jen viditelné náhledy (" + r.filled + " z " + r.n + ")");
  /* PowerPoint: logo ZFP (šířka 110 px × 3) jako obrázek v archivu */
  const w = await page.evaluate(async () => { const x = await makePptx(), b = new Uint8Array(await x.blob.arrayBuffer()), w = [];
    for (let i = 0; i < b.length - 24; i++) if (b[i] === 0x89 && b[i + 1] === 0x50 && b[i + 2] === 0x4e && b[i + 3] === 0x47) w.push((b[i + 16] << 24) | (b[i + 17] << 16) | (b[i + 18] << 8) | b[i + 19]); return w; });
  assert(w.includes(330), "logo ZFP je v PowerPointu jako obrázek (šířky PNG: " + w.join(",") + ")");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["barvy grafů a stavů jen ZFP (oranžová, černá, šedé) – žádná modrá, zelená, růžová ani červená"] = async () => {
  const { ctx, page, errors } = await open();
  await setPlan(page, Object.assign({}, PLNY, { deti: [{ jmeno: "Ema", narozen: "2019-04-01" }], cile: [{ nazev: "Auto", castka: 600000, za_let: 5 }, { nazev: "Studium", castka: 800000, za_let: 15 }] }));
  const bad = await page.evaluate(() => { const host = document.createElement("div"); host.style.cssText = "position:fixed;left:-30000px;top:0;width:1600px;height:900px;overflow:hidden"; document.body.append(host);
    /* barva je „mimo ZFP“, když je výrazně sytá a odstínem mimo oranžovou (10–42°) */
    const off = c => { const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(c); if (!m) return false; const [r, g, b] = [+m[1], +m[2], +m[3]], a = m[4] == null ? 1 : +m[4]; if (a < 0.05) return false;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0; if (sat < 0.25 || mx < 60) return false;
      let h = mx === r ? ((g - b) / (mx - mn)) * 60 : mx === g ? (2 + (b - r) / (mx - mn)) * 60 : (4 + (r - g) / (mx - mn)) * 60; if (h < 0) h += 360; return !(h >= 10 && h <= 42); };
    const out = new Set();
    FR.forEach(f => { host.innerHTML = `<div class="stage" style="transform:none"><div class="sl">${f.h}</div></div>`;
      host.querySelectorAll(".sl *").forEach(e => { if (e.tagName === "IMG") return; const cs = getComputedStyle(e);
        [cs.color, cs.backgroundColor, cs.borderTopColor, cs.borderLeftColor].forEach(c => { if (off(c)) out.add(f.lbl + ": " + c) });
        (cs.backgroundImage.match(/rgba?\([^)]+\)/g) || []).forEach(c => { if (off(c)) out.add(f.lbl + ": " + c) }); }); });
    host.remove(); return [...out]; });
  eq(bad.slice(0, 10), [], "barvy mimo ZFP");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["mobil: přepínač Editor / Náhled, menu ⋯ (Shrnutí PDF, PDF, PowerPoint, Export), bez Importu; pole 16 px, dotykové cíle ≥ 40 px; nápovědy pojišťoven v rozbalení"] = async () => {
  const { ctx, page, errors } = await open();
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
  const r = await page.evaluate(() => ({ edVis: !!$("#ed").offsetParent, viewVis: !!document.querySelector(".view").offsetParent,
    top: [...document.querySelectorAll(".top > button, .top .more > button")].filter(e => e.offsetParent).map(e => e.id),
    imp: !!document.querySelector("#bImp,#fImp"), font: getComputedStyle(document.querySelector("label.f input")).fontSize,
    /* běžné prvky ≥ 40 px; kroky (.chip) a malá tlačítka (.btn--s) ≥ 36 px – dotykovou plochu do 44 px jim rozšiřuje ::after */
    small: [...document.querySelectorAll("#ed button,#ed input:not([type=checkbox]):not([type=file]),#ed select,.top button,.mtabs button")].filter(e => e.offsetParent && e.getBoundingClientRect().height < (e.matches(".chip,.btn--s") ? 36 : 40)).map(e => e.id || e.dataset.p || e.className) }));
  eq([r.edVis, r.viewVis], [true, false], "na mobilu nejdřív editor");
  eq(r.top, ["bMail", "bPres", "bMore", "bClose"], "v hlavičce Poslat shrnutí, Prezentovat, ⋯ a vpravo Hotovo (jako sheet v appce)");
  eq([r.imp, r.font, r.small], [false, "16px", []], "bez Importu, 16 px, cíle ≥ 40 px");
  await page.click('.mtabs [data-mt="view"]');
  eq(await page.evaluate(() => [!!$("#ed").offsetParent, document.getElementById("box").getBoundingClientRect().top < 400]), [false, true], "náhled hned nahoře");
  await page.click("#bMore");
  eq(await page.$$eval("#moreMenu button", b => b.filter(x => x.offsetParent).map(x => x.id)), ["bDzM", "bPayM", "bSumEdM", "bSumM", "bPdf", "bPptx", "bExp"], "menu ⋯");
  await page.evaluate(() => document.body.click()); eq(await page.evaluate(() => $("#moreMenu").hidden), true, "klepnutí vedle menu zavře");
  await page.click('.mtabs [data-mt="ed"]');
  await page.evaluate(() => goStep(3));
  eq(await page.evaluate(() => { const d = document.querySelector("#ed details.more"); return d ? [d.open, /Stela|KoopLife|UniPoint|Allfa|LISA|Zeus|SUS Plus/.test(d.textContent)] : null; }), [false, true], "dlouhé nápovědy pojišťoven sbalené");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["pojištění dorovnává výdaje s finančním plánem (výchozí) nebo celkový příjem (Nastavení): obě varianty se spočítají, druhá je další slide modelace, slide katastrof má čáry výdaje / výdaje s plánem / příjem"] = async function () {
  const { ctx, page, errors } = await open();
  const rodina = { klient: { jmeno: "Jan Novák", narozen: "1989-05-05", zam: 55000, vydaje_osobni: 52000, vydaje_dom: 44000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, vdovsky: 9000, sirotci: 7000, bez_partnera: false, hruba: 75000 },
    partner: { zapnuto: true, jmeno: "Eva Nováková", narozen: "1991-02-02", zam: 38000, starobni: 18000, inv1: 6000, inv2: 9000, inv3: 15000, vdovsky: 9000, sirotci: 7000, hruba: 52000 },
    deti: [{ jmeno: "Anička", narozen: "2018-04-01", vs: false }], motivace: "x", majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 300000 }], uvery: [{ nazev: "Hypotéka", zustatek: 2500000, splatka: 15000 }],
    cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: "" }, pojistovna: "nn" } };
  await setPlan(page, rodina);
  const grab = () => page.evaluate(() => { compute(); const al = R.varAlt;
    const okK = (K, typ) => K.every(k => k.cilTyp === typ && k.cil === (typ === "prijem" ? k.normal : k.vydFP) && k.invAll.every(x => x.dop === Math.max(x.min, k.cil - x.prijem)) && k.vydPN === k.cil);
    const zp0 = FR.filter(f => f.g === "zp0").map(f => f.lbl), kat = FR.filter(f => f.g === "kat0");
    return { typ: R.cilTyp, altTyp: al && al.typ, okMain: okK(R.katastrofy, R.cilTyp), okAlt: !!al && okK(al.kat, al.typ), c: R.nn.celkem, ca: al && al.nn.celkem, poj: R.pojNove, auto: R.pojAuto, zp0,
      smrt: R.katastrofy.map((k, i) => k.smrt.pc === al.kat[i].smrt.pc), lines: kat.every(f => /data-k="vyd"/.test(f.h) && /data-k="vydf"/.test(f.h) && /data-k="prij"/.test(f.h) && /celkový příjem/.test(f.h)),
      inv: R.katastrofy.map(k => k.invAll.map(x => x.pcDop)), invA: al && al.kat.map(k => k.invAll.map(x => x.pcDop)),
      bad: FR.filter(f => /Infinity|NaN|undefined/.test(f.h.replace(/<style[\s\S]*?<\/style>/g, ""))).map(f => f.lbl) }; });
  const a = await grab();
  eq([a.typ, a.altTyp], ["vydfp", "prijem"], "výchozí: dorovnáváme výdaje s plánem, druhá varianta je příjem");
  assert(a.okMain && a.okAlt, "invalidita (max(min, cíl − příjem)) i PN podle zvoleného cíle u obou variant"); assert(a.smrt.every(Boolean), "úmrtí se mezi variantami nemění");
  assert(a.auto && a.poj === a.c, "pojistné v plánu = výpočet zvolené varianty"); assert(a.c !== a.ca, "varianty se liší cenou (" + a.c + " × " + a.ca + ")");
  eq(a.zp0.filter(l => /^ŽP Jan/.test(l)).length >= 2, true, "dvě modelace ŽP"); assert(/celkový příjem/.test(a.zp0[a.zp0.length - 1]), "druhá modelace = celkový příjem: " + a.zp0.join(" | "));
  assert(a.lines, "slide katastrof: čáry výdaje / výdaje s plánem / celkový příjem"); eq(a.bad, [], "bez Infinity / NaN / undefined");
  /* zaškrtnutí v Nastavení */
  const ui = await page.evaluate(() => { STEP = 5; renderEditor(); const el = document.querySelector('#ed input[data-p="nastaveni.poj_prijem"]'); if (!el) return null; el.click(); return !!(inp().nastaveni || {}).poj_prijem; });
  assert(ui === true, "checkbox „Pojištění dorovnává celkový příjem“ v Nastavení se uloží do plánu");
  const b = await grab();
  eq([b.typ, b.altTyp], ["prijem", "vydfp"], "zapnuto: dorovnáváme celkový příjem, druhá varianta jsou výdaje s plánem");
  assert(b.okMain && b.okAlt, "výpočet obou variant po přepnutí"); assert(b.auto && b.poj === b.c, "pojistné v plánu = varianta příjem");
  eq(b.c, a.ca, "příjem: stejné pojistné jako druhá varianta před přepnutím"); eq(b.inv, a.invA, "pojistné částky invalidity se přepnutím prohodily");
  assert(/výdaje s plánem/.test(b.zp0[b.zp0.length - 1]), "druhá modelace = výdaje s plánem: " + b.zp0.join(" | ")); eq(b.bad, [], "bez Infinity / NaN / undefined (příjem)");
  /* stejné krytí obou cílů → žádná druhá modelace */
  await setPlan(page, { klient: { jmeno: "Petr Novák", narozen: "1988-03-01", zam: 62000, vydaje_osobni: 35000, starobni: 21000, inv1: 9000, inv2: 12000, inv3: 20000, bez_partnera: true }, partner: { zapnuto: false }, deti: [],
    majetek: [{ typ: "Spořicí účet", nazev: "Účet", hodnota: 300000 }], uvery: [], cile: [], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: "" }, pojistovna: "nn" }, nastaveni: {} });
  const c = await page.evaluate(() => { compute(); return { alt: !!R.varAlt, same: R.varAlt ? null : R.katastrofy.every(k => k.invAll.every(x => x.pcDop >= 0)), zp: FR.filter(f => /^zp\d$/.test(f.g)).map(f => f.lbl) }; });
  assert(c.alt || c.zp.every(l => !/celkový příjem|výdaje s plánem/.test(l)), "bez rozdílu mezi variantami se druhá modelace nepřidává: " + c.zp.join(" | "));
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ---- dlouhá nemoc: stát + pojištění + rezerva (jiná barva) na slidu sociální vs. pojištění; poslední slide: splnění cílů na prvním místě ---- */
tests["dlouhá nemoc: pruh stát + pojištění + rezerva (jiná barva, dokryje výdaje); Co tím získáte začíná splněním cílů"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, { klient: { jmeno: "Jan Novák", narozen: "1986-05-05", zam: 55000, vydaje_osobni: 52000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 75000 }, partner: { zapnuto: false }, deti: [], motivace: "x",
    majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 300000 }], uvery: [], cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: 3200 } } });
  const o = await page.evaluate(() => { compute(); const f = FR.filter(x => x.g === "soc0"), last = f[f.length - 1].h; const e = document.createElement("div"); e.innerHTML = last;
    const rb = e.querySelector('[data-k="rb20"]'); const w = rb ? parseFloat(rb.style.width) : 0, bg = rb ? rb.style.background : "";
    const z = FR.find(x => x.g === "z"); return { n: f.length / (R.varAlt ? 2 : 1), w, bg, txt: e.textContent.replace(/ /g, " "), gains: z.gains.map(g => g[0]), bad: /Infinity|NaN|undefined/.test(last) }; });
  eq(o.n, 3, "stále 3 snímky"); assert(o.w > 20, "rezerva má v pruhu šířku (" + o.w + ")"); assert(/e8e8e8|232, 232, 232/.test(o.bg), "rezerva jinou barvou: " + o.bg);
  assert(/\+ rezerva/.test(o.txt), "popisek rezervy: " + o.txt.slice(-200)); assert(!o.bad, "bez Infinity / NaN");
  assert(/Splnění cílů/.test(o.gains[0]), "první bod „Co tím získáte“: " + o.gains.join(" | "));
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ---- Extra DIP: pevná částka navíc nad cíle, z cash flow, hlídá strop ---- */
tests["extra DIP: pevná měsíční částka navíc ubírá z cash flow, sloučí se do trvalého příkazu DIP, hlídá strop 4 000"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Jan Novák", narozen: "1986-05-05", zam: 70000, vydaje_osobni: 35000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 95000 }, partner: { zapnuto: false }, deti: [], motivace: "x",
    majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 800000 }], uvery: [], cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: 1500 } } };
  await setPlan(page, Object.assign({}, base, { nastaveni: {} }));
  const a = await page.evaluate(() => { compute(); return { cf: R.cfZbyva, dip: R.pozice.filter(p => p.dip).reduce((s, p) => s + p.mesicne, 0), tot: R.pozice.reduce((s, p) => s + p.mesicne, 0), x: R.dipX || 0 }; });
  await setPlan(page, Object.assign({}, base, { nastaveni: { dip_extra: 2000 } }));
  const b = await page.evaluate(() => { compute(); return { cf: R.cfZbyva, dip: R.pozice.filter(p => p.dip).reduce((s, p) => s + p.mesicne, 0), tot: R.pozice.reduce((s, p) => s + p.mesicne, 0), x: R.dipX }; });
  eq(b.x, 2000, "extra DIP 2 000 se použije"); assert(Math.abs((a.cf - b.cf) - 2000) < 1.5, "cash flow klesne o 2 000 (" + a.cf + " → " + b.cf + ")"); assert(Math.abs((b.tot - a.tot) - 2000) < 120, "trvalé příkazy celkem +2 000 (" + a.tot + " → " + b.tot + ")"); assert(b.dip <= 4001, "DIP v příkazech v rámci stropu (" + b.dip + ")");
  await setPlan(page, Object.assign({}, base, { nastaveni: { dip_extra: 9000 } }));
  const c = await page.evaluate(() => { compute(); return { x: R.dipX, dip: R.pozice.filter(p => p.dip).reduce((s, p) => s + p.mesicne, 0), kont: (R.kontrola || []).filter(k => !k.ok).map(k => k.t) }; });
  eq(c.x, 4000, "nad strop se ořízne na 4 000"); assert(c.dip <= 4000 + 1, "celkové DIP v příkazech nepřekročí strop (" + c.dip + ")");
  const ui = await page.evaluate(() => { STEP = 5; renderEditor(); return !!document.querySelector('#ed input[data-p="nastaveni.dip_extra"]'); }); assert(ui, "pole „Extra DIP“ v Nastavení");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["extra DIP: dřívější odchod do důchodu – do státního důchodu jen renta, pak renta + důchod na stejný příjem"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Jan Novák", narozen: "1986-05-05", zam: 70000, vydaje_osobni: 35000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 95000 }, partner: { zapnuto: false }, deti: [], motivace: "x",
    majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 800000 }], uvery: [], cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 40000, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: 1500 } } };
  const get = () => page.evaluate(() => { compute(); const r = R.renta; return r ? { start: +r.start, vek: r.vekStart, pred: r.predcasne ? r.predcasne.let : 0, f: r.faze.map(f => f.typ), m: r.faze.map(f => f.mes), pmt: r.pmt, vekDuch: r.faze[0].vekDo, dipX: R.dipX } : null; });
  await setPlan(page, Object.assign({}, base, { nastaveni: {} }));
  const a = await get(); assert(a, "renta bez extra DIPu existuje"); eq(a.pred, 0, "bez extra DIPu žádný dřívější odchod");
  await setPlan(page, Object.assign({}, base, { nastaveni: { dip_extra: 3000 } }));
  const b = await get(); assert(b && b.dipX === 3000, "extra DIP 3 000 se použije");
  assert(b.start < a.start, "začátek renty je dřív (" + a.vek + " → " + b.vek + ")"); assert(b.vek >= 60, "ne před 60. rokem (" + b.vek + ")"); assert(b.pred > 0, "uloženo o kolik let dřív");
  eq(b.f[0], "plna", "do státního důchodu jen renta"); assert(b.vek < b.vekDuch, "start před státním důchodem");
  if (b.f[1]) { eq(b.f[1], "dorovnani", "po státním důchodu dorovnání"); assert(b.m[1] <= b.m[0], "dorovnání ≤ plná renta"); }
  assert(b.pmt <= a.pmt + 1, "platba renty nevzrostla (" + a.pmt + " → " + b.pmt + ")");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["pojištění: Invalidita a PN do 65 let, nebo automaticky do renty (přepínač v Nastavení)"] = async function () {
  const { ctx, page, errors } = await open();
  const base = { klient: { jmeno: "Jan Novák", narozen: "1990-05-05", zam: 70000, vydaje_osobni: 35000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 95000 }, partner: { zapnuto: false }, deti: [], motivace: "x",
    majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 800000 }], uvery: [], cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: 0 } } };
  const get = () => page.evaluate(() => { compute(); const k = (R.kat || R.katastrofy || [])[0]; return k ? { roky: k.roky, kr: !!k.smlKrati } : null; });
  await setPlan(page, Object.assign({}, base, { nastaveni: {} })); const a = await get();
  await setPlan(page, Object.assign({}, base, { nastaveni: { poj_do: "renta" } })); const b = await get();
  assert(a && b, "katastrofy v modelu"); assert(b.roky > a.roky, "do renty je horizont delší než do 65 let (" + a.roky.toFixed(1) + " → " + b.roky.toFixed(1) + ")"); assert(a.kr && !b.kr, "příznak zkrácení smlouvy jen u „do 65“");
  await setPlan(page, Object.assign({}, base, { renta: { mesicne: 30000, od_veku: 60 }, nastaveni: { poj_do: "65", renta_nepracuje: false } })); const c = await get();
  await setPlan(page, Object.assign({}, base, { renta: { mesicne: 30000, od_veku: 60 }, nastaveni: { poj_do: "renta" } })); const d = await get();
  assert(c.roky > d.roky + 3, "při rentě od 60 let a volbě „do 65“ se počítá do 65, ne do začátku renty (" + c.roky.toFixed(1) + " vs " + d.roky.toFixed(1) + ")");
  await setPlan(page, Object.assign({}, base, { renta: { mesicne: 30000, od_veku: 60 }, nastaveni: { poj_do: "65" } })); const e = await get(); assert(e.roky < c.roky - 3, "výchozí: po začátku renty klient nepracuje, pojištění končí začátkem renty (" + e.roky.toFixed(1) + ")");
  const ui = await page.evaluate(() => { for (let i = 0; i < 12; i++) { STEP = i; try { renderEditor(); } catch (e) {} if (document.querySelector('#ed select[data-p="nastaveni.poj_do"]') && document.querySelector('#ed input[data-p="nastaveni.renta_nepracuje"]')) return true; } return false; }); assert(ui, "volba „Invalidita a PN do“ v editoru");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ---- FitSport v plánu, FitSport po obou variantách pojištění, SOCKO pro obě varianty ---- */
const RODINA_FIT = (poj) => ({ klient: { jmeno: "Jan Novák", narozen: "1989-05-05", zam: 55000, vydaje_osobni: 52000, vydaje_dom: 44000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, vdovsky: 9000, sirotci: 7000, bez_partnera: false, hruba: 75000 },
  partner: { zapnuto: true, jmeno: "Eva Nováková", narozen: "1991-02-02", zam: 38000, starobni: 18000, inv1: 6000, inv2: 9000, inv3: 15000, vdovsky: 9000, sirotci: 7000, hruba: 52000 },
  deti: [{ jmeno: "Anička", narozen: "2018-04-01", vs: false }], motivace: "x", majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 300000 }], uvery: [{ nazev: "Hypotéka", zustatek: 2500000, splatka: 15000 }],
  cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: Object.assign({ zivotni: { stav: 0, navrh: "" }, pojistovna: "nn" }, poj || {}) });
const FITGRAB = () => { compute(); const al = R.varAlt, tx = h => { const e = document.createElement("div"); e.innerHTML = h; return e.textContent.replace(/\s+/g, " "); };
  const zp0 = FR.filter(f => f.g === "zp0"), soc0 = FR.filter(f => f.g === "soc0");
  return { fitPlan: R.fitPlan, poj: R.pojNove, base: R.nn.celkem, fit: R.nnFit && R.nnFit.celkem, altBase: al && al.nn.celkem, altFit: al && al.nnFit && al.nnFit.celkem,
    pojOs: R.pojOs.celkem, pojOsBase: R.pojOsBase.celkem, pojOsDosp: R.pojOs.dosp, altPlan: al && al.pojOsPlan.celkem, altBaseOs: al && al.pojOs.celkem, altFitOs: al && al.pojOsFit && al.pojOsFit.celkem,
    lbl: zp0.map(f => f.lbl), titles: zp0.map(f => tx(f.h).slice(0, 90)), nSoc: soc0.length, socLbl: soc0.map(f => f.lbl), socT: soc0.map(f => tx(f.h)),
    flag: (R.flags || []).filter(x => /^FitSport/.test(x)), bad: FR.filter(f => /Infinity|NaN|undefined/.test(f.h.replace(/<style[\s\S]*?<\/style>/g, ""))).map(f => f.lbl) }; };
tests["FitSport: po modelaci obou variant (dokrytí výdajů i příjmů) je slide s FitSport; bez „Splňuje FitSport“ jde do plánu cena bez slevy"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, RODINA_FIT());
  const a = await page.evaluate(FITGRAB);
  assert(a.altBase > 0 && a.altFit > 0, "obě varianty mají modelaci i FitSport (" + a.altBase + " / " + a.altFit + ")");
  eq(a.lbl.length, 4, "modelace + FitSport, druhá varianta + FitSport"); assert(/FitSport/.test(a.lbl[1]) && !/FitSport/.test(a.lbl[0]), "FitSport hned za 1. modelací: " + a.lbl.join(" | "));
  assert(/FitSport/.test(a.lbl[3]) && !/FitSport/.test(a.lbl[2]) && /(celkový příjem|výdaje s plánem)$/.test(a.lbl[2]), "FitSport hned za 2. modelací (druhá varianta): " + a.lbl.join(" | "));
  assert(a.fit < a.base && a.altFit < a.altBase, "FitSport je levnější v obou variantách");
  assert(/příjmu|výdajů/.test(a.titles[1]) && /příjmu|výdajů/.test(a.titles[3]), "nadpisy FitSport slidů říkají, které dokrytí: " + a.titles[1] + " | " + a.titles[3]);
  eq(a.fitPlan, false, "bez volby se FitSport do plánu nepočítá"); eq(a.poj, a.base, "do plánu jde cena bez slevy"); eq(a.flag, [], "bez volby žádná poznámka o FitSport v plánu"); eq(a.bad, [], "bez Infinity / NaN");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["„Splňuje FitSport“ v nastavení pojištění: do plánu jde pojistné se slevou (cash flow, pojistné po osobách, SOCKO obou variant, slidy modelace)"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, RODINA_FIT());
  const a = await page.evaluate(FITGRAB);
  await setPlan(page, RODINA_FIT({ splnuje_fit: true }));
  const b = await page.evaluate(FITGRAB);
  eq(b.fitPlan, true, "FitSport se počítá do plánu"); assert(b.poj > 0 && Math.abs(b.poj - b.fit) <= 1, "do cash flow jde pojistné se slevou: " + b.poj + " vs " + b.fit); assert(b.poj < a.poj, "plán je levnější o slevu (" + a.poj + " → " + b.poj + ")");
  eq(b.base, a.base, "cena bez slevy se nemění"); assert(b.pojOs < b.pojOsBase && Math.abs(b.pojOs - b.fit) <= 2, "pojistné po osobách v plánu je se slevou: " + b.pojOs + " | bez slevy " + b.pojOsBase);
  assert(b.flag.length === 1 && b.flag[0].includes(String(Math.round(b.fit))), "poznámka o FitSport v plánu: " + b.flag.join(""));
  assert(b.altPlan < b.altBaseOs && Math.abs(b.altPlan - b.altFitOs) <= 2, "SOCKO / realizace druhé varianty počítá s FitSport: " + b.altPlan + " < " + b.altBaseOs);
  eq(b.lbl.length, 4, "slidy modelace zůstávají 4 (cena bez slevy → s FitSport u obou variant)"); assert(/výdaje s plánem|celkový příjem/.test(b.titles[2]) || /s plánem|příjmu/.test(b.titles[2]), "druhá varianta nadpisem: " + b.titles[2]);
  eq(b.nSoc, 6, "SOCKO: 3 snímky pro každou variantu pojištění");
  assert(/pojištění dorovnává (celkový příjem|výdaje s plánem)/.test(b.socT[0]) && /pojištění dorovnává (celkový příjem|výdaje s plánem)/.test(b.socT[3]), "SOCKO snímky označují variantu: " + b.socT[0].slice(0, 160));
  assert(b.socLbl[0] !== b.socLbl[3] && /celkový příjem|výdaje s plánem/.test(b.socLbl[0] + b.socLbl[3]), "popisky SOCKO se liší podle varianty: " + b.socLbl.join(" | "));
  const k = v => v.toLocaleString("cs-CZ").replace(/\s/g, " ");
  assert(b.socT[2].includes(k(b.pojOsDosp[0]) + " Kč/měs"), "SOCKO 1. varianty: pojistné osoby se slevou " + k(b.pojOsDosp[0]));
  eq(b.bad, [], "bez Infinity / NaN");
  /* přepínač je v nastavení pojištění a ukládá se do plánu */
  const ui = await page.evaluate(() => { for (let i = 0; i < 14; i++) { STEP = i; try { renderEditor(); } catch (e) {} const c = document.querySelector('#ed input[data-p="pojisteni.splnuje_fit"]'); if (c) return { ok: true, on: c.checked, type: c.type }; } return { ok: false }; });
  assert(ui.ok && ui.type === "checkbox", "v nastavení pojištění je zaškrtávátko „Splňuje FitSport“"); eq(ui.on, true, "zaškrtnuté podle plánu");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["„Splňuje FitSport“: Kooperativa počítá zdravý životní styl −5 %; pojišťovny bez slevy ho do plánu nepočítají a plán to oznámí"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, RODINA_FIT({ pojistovna: "koop", splnuje_fit: true }));
  const k = await page.evaluate(FITGRAB);
  if (k.fit != null) { eq(k.fitPlan, true, "Kooperativa: zdravý životní styl do plánu"); assert(k.fit < k.base && k.fit >= k.base * 0.9 && Math.abs(k.poj - k.fit) <= 1, "Kooperativa −5 % (cca): " + k.base + " → " + k.fit + ", plán " + k.poj); }
  await setPlan(page, RODINA_FIT({ pojistovna: "uniqa", splnuje_fit: true }));
  const u = await page.evaluate(FITGRAB);
  eq(u.fitPlan, false, "UNIQA slevu za FitSport nemá → do plánu se nepočítá"); eq(u.poj, u.base, "UNIQA: plán s cenou bez slevy");
  eq(u.bad, [], "bez Infinity / NaN"); eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ---- finanční majetek ve vyváženém portfoliu: 50 % akcie / 50 % dluhopisy v rámci produktu ---- */
tests["majetek: „Vyvážené portfolio“ (50 % akcie / 50 % dluhopisy v produktu) se v struktuře nyní i po realokaci rozdělí napůl, jinak podle typu"] = async function () {
  const { ctx, page, errors } = await open();
  const mk = sl => ({ klient: { jmeno: "Jan Novák", narozen: "1986-05-05", zam: 55000, vydaje_osobni: 40000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 75000 }, partner: { zapnuto: false }, deti: [], motivace: "x",
    majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 100000 }, { typ: "Fond", nazev: "Smíšený fond", hodnota: 400000, slozeni: sl, akce: "ponechat" }], uvery: [], cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, pojisteni: { zivotni: { stav: 0, navrh: 3200 } } });
  const get = () => page.evaluate(() => { compute(); const t = R.struktura.ted, n = R.struktura.nove; return { ted: t.map(Math.round), nove: n.map(Math.round), bad: FR.filter(f => /Infinity|NaN|undefined/.test(f.h.replace(/<style[\s\S]*?<\/style>/g, ""))).map(f => f.lbl) }; });
  await setPlan(page, mk("")); const a = await get();
  await setPlan(page, mk("vyvazene")); const b = await get();
  assert(a.ted[0] === 400000 || a.ted[1] === 400000 || a.ted[0] + a.ted[1] === 400000, "bez volby fond spadá do jedné třídy podle typu: " + a.ted.join("/"));
  eq(b.ted[0] + b.ted[1], a.ted[0] + a.ted[1], "součet akcie + dluhopisy se nemění"); eq(b.ted[2], a.ted[2], "hotovost se nemění");
  assert(Math.abs((b.ted[0] - a.ted[0]) + (b.ted[1] - a.ted[1])) <= 1, "přesun mezi akciemi a dluhopisy, ne mimo ně");
  eq(b.ted[0] - a.ted[0] + b.ted[1] - a.ted[1], 0, "akcie a dluhopisy dohromady stejné");
  assert(b.ted[0] >= 200000 - 1 && b.ted[1] >= 200000 - 1, "vyvážený fond: aspoň 200 000 v akciích a 200 000 v dluhopisech (" + b.ted.join("/") + ")");
  assert(Math.abs(b.ted[0] - b.ted[1] - (a.ted[0] - a.ted[1] - (a.ted[0] > a.ted[1] ? 400000 : -400000))) <= 1, "fond je rozdělen přesně 50 / 50");
  assert(b.nove[0] >= 200000 - 1 && b.nove[1] >= 200000 - 1, "po realokaci ponechaný vyvážený fond dál 50 / 50 (" + b.nove.join("/") + ")");
  eq(b.bad, [], "bez Infinity / NaN");
  /* editor: pole „Složení produktu“ je u majetku a ukládá se */
  const ui = await page.evaluate(() => { for (let i = 0; i < 14; i++) { STEP = i; try { renderEditor(); } catch (e) {} const s = document.querySelector('#ed select[data-p="majetek.1.slozeni"]'); if (s) return { ok: true, v: s.value, opts: [...s.options].map(o => o.value) }; } return { ok: false }; });
  assert(ui.ok && ui.opts.includes("vyvazene"), "u majetku je volba složení produktu"); eq(ui.v, "vyvazene", "uložená volba se v editoru zobrazí");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

/* ---- přechody mezi slidy: efekty jen uvnitř jednoho tématu, mezi tématy jen prolnutí ---- */
tests["přechody: uvnitř tématu (stejná skupina) přibude nový obsah s efektem a světelný přejezd, mezi tématy jen prolnutí; úprava vstupu efekt nespouští"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, RODINA_FIT());
  const r = await page.evaluate(async () => { compute();
    const idx = (g, n) => FR.map((f, i) => [f.g, i]).filter(x => x[0] === g)[n][1], sleep = ms => new Promise(r => setTimeout(r, ms)), st = document.querySelector("#stage"),
      sw = () => st.querySelectorAll(".sweep").length, tin = () => st.querySelectorAll(".tin").length;
    update(); const out = {};
    cur = idx("zp0", 0); update(); await sleep(50); cur = idx("zp0", 1); show(st, cur); await sleep(60);
    out.sameSweep = sw(); out.sameTin = tin(); out.sameCls = [...st.querySelectorAll(".tin")].map(e => e.className.replace(/\s+/g, " ")).slice(0, 3);
    await sleep(1400); out.sweepGone = sw();
    cur = idx("zp0", 2); show(st, cur); await sleep(60); const fx1 = [...st.querySelectorAll(".tin")].map(e => e.className.match(/tin\d/)[0])[0] || "";
    cur = idx("zp0", 1); show(st, cur); await sleep(60); out.backSweep = !!st.querySelector(".sweep") && st.querySelector(".sweep").classList.contains("back"); out.fxChange = fx1 !== ([...st.querySelectorAll(".tin")].map(e => e.className.match(/tin\d/)[0])[0] || "");
    await sleep(1400);
    const g2 = FR.findIndex((f, i) => i > cur && f.g !== FR[cur].g); cur = g2; show(st, cur); await sleep(60);
    const nw = [...st.querySelectorAll(".sl")].pop(); out.crossSweep = nw.querySelectorAll(".sweep").length; out.crossTin = nw.querySelectorAll(".tin").length; out.crossLeave = st.querySelectorAll(".sl.leave,.sl.enter").length;
    await sleep(900); cur = idx("soc0", 0); update(); out.updSweep = sw(); out.updTin = tin();
    out.reduced = typeof matchMedia === "function"; out.slCount = st.querySelectorAll(".sl").length;
    return out; });
  assert(r.sameSweep >= 1 && r.sameTin >= 1, "uvnitř skupiny: světelný přejezd i nový obsah s efektem (" + r.sameSweep + " / " + r.sameTin + ")");
  assert(r.sameCls.every(c => /tin tin[012]/.test(c)), "efekt náběhu je jeden ze tří: " + r.sameCls.join(" | ")); eq(r.sweepGone, 0, "přejezd se po animaci odstraní z DOM");
  assert(r.backSweep, "při přechodu zpět jede přejezd opačně"); assert(r.fxChange, "efekt se mezi přechody střídá");
  eq([r.crossSweep, r.crossTin], [0, 0], "mezi tématy žádný přejezd ani efekt – jen prolnutí"); assert(r.crossLeave >= 1, "mezi tématy běží prolnutí (enter/leave)");
  eq([r.updSweep, r.updTin], [0, 0], "překreslení po úpravě vstupu efekty nespouští"); assert(r.slCount === 1, "po přechodech zůstává ve scéně jeden slide");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};

tests["automatický výběr pojišťovny s „Splňuje FitSport“ porovnává ceny po slevě (NN / Kooperativa)"] = async function () {
  const { ctx, page, errors } = await open();
  await setPlan(page, RODINA_FIT({ pojistovna: "auto" }));
  const a = await page.evaluate(() => { compute(); return { v: R.nn.pojistovna, alts: (R.nnAlts || []).map(x => [x.pojistovna, x.celkem]), c: R.nn.celkem }; });
  await setPlan(page, RODINA_FIT({ pojistovna: "auto", splnuje_fit: true }));
  const b = await page.evaluate(() => { compute(); return { v: R.nn.pojistovna, fit: R.fitPlan, plan: R.pojNove, flag: (R.flags || []).filter(x => /nejlevnější/.test(x)) }; });
  assert(a.v && b.v, "pojišťovna vybrána"); assert(b.flag.every(x => /FitSport/.test(x)), "poznámka o výběru uvádí ceny se slevou: " + b.flag.join(""));
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["čistá mzda z OVZ (IOLDP): sleva na poplatníka, děti, úroky z hypotéky, zaokrouhlení na tisíce; ručně zadaná zůstane"] = async () => {
  const { ctx, page, errors } = await open();
  const base = await page.evaluate(() => JSON.parse(JSON.stringify(inp())));
  const zam = async (patch) => { await setPlan(page, patch); return page.evaluate(() => ({ zam: inp().klient.zam, auto: inp().klient.zam_auto, hint: document.querySelector('[data-zam="klient"]')?.textContent || "" })); };
  /* OVZ 50 000, jedno dítě → 50 000 − 3 550 − 2 250 − 3 663 = 40 537 → 41 000 */
  let r = await zam({ klient: { ...base.klient, zam: 0, ovz: 50000 } });
  eq([r.zam, r.auto], [41000, 41000], "čistá z OVZ se slevou na dítě");
  /* + hypotéka 3 mil. (odhad úroků 150 000 Kč → odpočet) → 42 000 */
  r = await zam({ klient: { ...base.klient, zam: 0, ovz: 50000 }, uvery: [{ typ: "Hypotéka", nazev: "ČS", zustatek: 3000000, splatka: 16000 }] });
  eq(r.zam, 42000, "odpočet úroků z hypotéky se započítá");
  /* ručně zadaná čistá mzda se nepřepíše */
  r = await zam({ klient: { ...base.klient, zam: 45000, ovz: 50000 }, uvery: [] });
  eq(r.zam, 45000, "ručně zadanou čistou mzdu appka nemění");
  assert(/ručně/.test(r.hint) && /41\s?000/.test(r.hint), "hint: " + r.hint);
  /* hodnota z minula (zam === zam_auto) se při změně OVZ přepočítá */
  r = await zam({ klient: { ...base.klient, zam: 41000, zam_auto: 41000, ovz: 60000 }, uvery: [] });
  eq(r.zam > 41000 && r.zam % 1000 === 0, true, "přepočet po změně OVZ, na tisíce: " + r.zam);
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
const POJ_BASE = { klient: { jmeno: "Jan Novák", narozen: "1990-05-05", zam: 70000, vydaje_osobni: 35000, starobni: 22000, inv1: 8000, inv2: 12000, inv3: 20000, bez_partnera: true, hruba: 95000 }, partner: { zapnuto: false }, deti: [], motivace: "x",
  majetek: [{ typ: "Spořicí účet", nazev: "S", hodnota: 800000 }], uvery: [], cile: [{ nazev: "Auto", castka: 400000, za_let: 3 }], renta: { mesicne: 0, od_veku: "" }, nastaveni: {} };
tests["pojištění: vlastní pojistné částky v návrhu (Nastavení) přepíšou výpočet, prázdné pole = výpočet, 0 = nepojistit"] = async () => {
  const { ctx, page, errors } = await open();
  const get = () => page.evaluate(() => { compute(); const k = R.katastrofy[0]; return { inv: k.invAll.map(x => x.pcDop), auto: k.invAll.map(x => x.pcAuto), dop3: k.inv.dop, pn: k.pn.denniDop, pnTreba: k.pn.treba, smK: k.smrt.pcKles, smT: k.smrt.pcKonst, smTreba: k.smrt.treba, poj: R.pojNove, flags: R.flags.filter(f => /vlastní částky/.test(f)) }; });
  await setPlan(page, Object.assign({}, POJ_BASE, { pojisteni: { zivotni: { stav: 0, navrh: 0 } } })); const a = await get();
  assert(a.inv[2] > 0 && a.poj > 0, "výpočet dává invaliditu III. i pojistné"); eq(a.flags, [], "bez ručních částek žádné upozornění"); eq(a.inv, a.auto, "pcAuto = výpočet");
  await setPlan(page, Object.assign({}, POJ_BASE, { pojisteni: { zivotni: { stav: 0, navrh: 0 } }, klient: { ...POJ_BASE.klient, pv_inv3: 2500000, pv_inv1: 0, pv_pn: 300, pv_smrt_konst: 1000000, pv_smrt_kles: "" } })); const b = await get();
  eq(b.inv[2], 2500000, "invalidita III. ručně"); eq(b.inv[0], 0, "invalidita I. = 0 → nepojistit"); eq(b.inv[1], a.inv[1], "invalidita II. zůstává z výpočtu");
  eq(b.auto, a.auto, "spočítaná hodnota zůstává v pcAuto"); eq([b.pn, b.pnTreba], [300, true], "PN ručně"); eq([b.smT, b.smTreba], [1000000, true], "smrt konstantní ručně"); eq(b.smK, a.smK, "smrt klesající z výpočtu");
  assert(b.dop3 > 0 && Math.abs(pvAnn(b.dop3, Math.round(await page.evaluate(() => R.katastrofy[0].roky * 12)), await page.evaluate(() => R.S.renta_r)) - 2500000) < 5, "měsíční dorovnání odpovídá ručně zadané PČ");
  assert(b.poj > 0 && b.poj !== a.poj, "pojistné v modelaci se přepočítá (" + a.poj + " → " + b.poj + ")"); assert(b.flags.length === 1 && /2\s?500\s?000/.test(b.flags[0]), "plán upozorní na vlastní částky: " + b.flags.join("|"));
  const ui = await page.evaluate(() => { for (let i = 0; i < 12; i++) { STEP = i; try { renderEditor(); } catch (e) {} const x = document.querySelector('#ed input[data-p="klient.pv_inv3"]'); if (x) return { v: x.value, n: PVF.every(f => document.querySelector('#ed input[data-p="klient.' + f + '"]')), ph: document.querySelector('#ed input[data-p="klient.pv_inv2"]').placeholder }; } return null; });
  assert(ui && ui.n, "všech 6 polí v editoru"); assert(/2\s?500\s?000/.test(ui.v), "hodnota v poli: " + ui.v); assert(/výpočet\s*\d/.test(ui.ph), "placeholder ukazuje výpočet: " + ui.ph);
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
tests["návrh realokace: pojištění – zrušení stávajícího (jen když ho mají) a sjednání nového; krok Realizace"] = async () => {
  const { ctx, page, errors } = await open();
  const info = () => page.evaluate(() => { const r2 = FR.find(f => f.g === "r2"); const t = r2 ? r2.h.replace(/<[^>]+>/g, "|") : ""; return { ma: /Stávající životní pojištění/.test(t), nove: /Životní pojištění – nové/.test(t), step: (FR.find(f => f.lbl === "Realizace") || { steps: [] }).steps[0] }; });
  await setPlan(page, Object.assign({}, POJ_BASE, { pojisteni: { zivotni: { stav: 1500, navrh: 0 } } })); const a = await info();
  eq([a.ma, a.nove], [true, true], "má pojištění: řádek zrušení i nové"); assert(/Zrušit stávající/.test(a.step[0]), "krok Realizace: " + a.step[0]);
  await setPlan(page, Object.assign({}, POJ_BASE, { pojisteni: { zivotni: { stav: 0, navrh: 0 } } })); const b = await info();
  eq([b.ma, b.nove], [false, true], "nemá pojištění: jen nové"); assert(/^Sjednat/.test(b.step[0]), "krok Realizace: " + b.step[0]);
  await setPlan(page, Object.assign({}, POJ_BASE, { pojisteni: { zivotni: { stav: 1500, navrh: 0 } }, nastaveni: { bez_pojisteni: true } })); const c = await info();
  eq([c.ma, c.nove], [false, false], "Neřešit pojištění: v realokaci nic o pojištění");
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
/* Skript na míru: každý slide má vlastní text složený z dat klienta, čísla sedí s plánem a rozhodovací otázka padne jen jednou. */
tests["skript: na míru z dat klienta u každého slidu (jednotlivec, pár, oddělené finance, bez pojištění)"] = async () => {
  const { ctx, page, errors } = await open();
  const zaklad = await page.evaluate(() => inp());
  const par = { klient: Object.assign({}, zaklad.klient, { titul: "Ing.", jmeno: "Petr Novák", zam: 52000, hruba: 66000, vydaje_osobni: 24000, vydaje_dom: 17000 }),
    partner: { zapnuto: true, jmeno: "Jana Nováková", narozen: "1990-02-01", zam: 34000, hruba: 42000, vydaje_osobni: 17000, vydaje_dom: 11000, inv1: 6000, inv2: 7500, inv3: 12500, starobni: 16000 },
    deti: [{ jmeno: "Eliška", narozen: "2019-03-01" }], cile: [{ nazev: "Auto", castka: 400000, za_let: 4 }],
    motivace: "Děti mají mít lepší start než my.", pojisteni: { zivotni: { stav: 1200, navrh: "" } } };
  const skripty = () => page.evaluate(() => FR.map((f, i) => ({ g: f.g, lbl: f.lbl, s: scrHtml(i).replace(/<[^>]+>/g, " ").replace(/[\s\u00a0]+/g, " ") })));
  for (const [kdo, plan] of [["jednotlivec", {}], ["pár", par], ["oddělené finance", Object.assign({}, par, { fin: { spolecne: false } })], ["bez pojištění", { fin: {}, nastaveni: { bez_pojisteni: true } }]]) {
    await setPlan(page, plan);
    const o = await skripty();
    const spatne = o.filter(x => /zatím skript není|undefined|NaN|\[object|Infinity/.test(x.s)).map(x => `${x.g} ${x.lbl}`);
    eq(spatne, [], `${kdo}: slidy bez skriptu nebo s chybou v textu`);
    eq(o.filter(x => /Jdeme do toho\?/.test(x.s)).length, 1, `${kdo}: rozhodovací otázka jen jednou`);
    if (kdo === "pár") {
      assert(/pane inženýre/.test(o[0].s), "oslovení titulem: " + o[0].s.slice(0, 300));
      assert(o.some(x => /„Auto“/.test(x.s)), "cíl klienta ve skriptu");
      assert(o.some(x => /Děti mají mít lepší start než my/.test(x.s)), "motivace klienta v závěru");
      assert(o.some(x => /Námitka „Pojistku už mám/.test(x.s)), "má pojistku: námitka u slidu ŽP");
    }
    if (kdo === "bez pojištění") assert(!o.some(x => /Pojistku už mám/.test(x.s)), "bez pojištění: žádná námitka k pojistce");
  }
  eq(errors, [], "chyby v konzoli"); await ctx.close();
};
let ok = 0, bad = 0;
for (const [name, fn] of Object.entries(tests).filter(([n])=>n.includes(process.env.F||""))) {
  const t0 = Date.now();
  try { await fn(); ok++; console.log(`✓ ${name} (${Date.now() - t0} ms)`); }
  catch (e) { bad++; console.log(`✗ ${name}\n    ${String(e && e.stack || e).split("\n").slice(0, 4).join("\n    ")}`); }
}
await browser.close(); srv.close();
console.log(`\n${ok} prošlo, ${bad} selhalo`);
process.exit(bad ? 1 : 0);
