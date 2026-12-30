import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { initSync } from "./wasm/halma_core.js";
import { NepServer } from "./nep-server";
import { zetInBeeld } from "./test-zicht";
import { ApiFout, liveAdres, volgPotje, type Bericht, type Stand } from "./online";

beforeAll(() => {
  initSync({ module: readFileSync("src/wasm/halma_core_bg.wasm") });
});

let server: NepServer;

beforeEach(() => {
  server = new NepServer();
  server.voegSpelerToe("Anna");
  server.voegSpelerToe("Ben");
  server.voegSpelerToe("Carl");
  vi.stubGlobal("fetch", vi.fn((u: string, i?: RequestInit) => server.fetch(u, i)));
  vi.stubGlobal("WebSocket", server.WebSocket);
});
afterEach(() => vi.unstubAllGlobals());

function volg(sleutel: string, potjeId = 1, wacht = [10]) {
  const standen: Stand[] = [];
  const berichten: Bericht[] = [];
  const fouten: ApiFout[] = [];
  const verbonden: boolean[] = [];
  const stop = volgPotje(sleutel, potjeId, {
    opStand: (s) => standen.push(s),
    opBericht: (b) => berichten.push(b),
    opFout: (e) => fouten.push(e),
    opVerbonden: (ok) => verbonden.push(ok),
    wacht,
  });
  return { standen, berichten, fouten, verbonden, stop };
}

test("het live adres is dezelfde server met ws of wss", () => {
  expect(liveAdres(7)).toBe(`ws://${location.host}/api/potjes/7/live`);
});

test("twee Spelers zien elkaars Zet en Bericht direct over de WebSocket", async () => {
  const p = server.maakPotje([1, 2], 2);
  const anna = volg("sleutel1");
  const ben = volg("sleutel2");
  await vi.waitFor(() => expect(p.luisteraars.size).toBe(2));
  expect(anna.verbonden).toEqual([true]);

  // Anna (plek 1, in de stand 0) heeft een steen die kan bewegen.
  const stand = Array.from(p.game.stand());
  const van = stand.findIndex((v, i) => v === 0 && p.game.geldige_bestemmingen(i).length > 0);
  const naar = p.game.geldige_bestemmingen(van)[0];
  await server.fetch(`/api/potjes/1/zetten`, {
    method: "POST",
    headers: { Authorization: "Bearer sleutel1" },
    body: JSON.stringify({ van, naar }),
  });
  server.berichtVan(p, 1, "Hi Ben");
  await vi.waitFor(() => expect(ben.standen.at(-1)?.versie).toBe(1));
  await vi.waitFor(() => expect(ben.berichten.map((b) => b.tekst)).toEqual(["Hi Ben"]));
  expect(anna.standen.at(-1)?.laatste_zet).toMatchObject({ soort: "zet", van, naar });
  anna.stop();
  ben.stop();
  await vi.waitFor(() => expect(p.luisteraars.size).toBe(0));
});

test("wie niet meedoet krijgt een fout en de app stopt met volgen", async () => {
  server.maakPotje([1, 2], 2);
  const carl = volg("sleutel3");
  await vi.waitFor(() => expect(carl.fouten.map((f) => f.status)).toEqual([403]));
  const onbekend = volg("fout");
  await vi.waitFor(() => expect(onbekend.fouten.map((f) => f.status)).toEqual([401]));
  expect(server.verzoeken.filter((v) => v.startsWith("WS ")).length).toBe(2);
});

test("valt de WebSocket weg, dan haalt de app de stand op en verbindt opnieuw", async () => {
  const p = server.maakPotje([1, 2], 2);
  const anna = volg("sleutel1");
  await vi.waitFor(() => expect(p.luisteraars.size).toBe(1));
  server.verbreek(p);
  // Wacht op de uitkomst zelf (weg en weer verbonden). Wachten op luisteraars.size === 1 slaagt al voordat de verbinding wegvalt, en dan is de
  // controle hieronder een race (één keer mislukt in een volledige check met Rust en web tegelijk).
  await vi.waitFor(() => expect(anna.verbonden).toEqual([true, false, true]));
  expect(p.luisteraars.size).toBe(1);
  expect(server.verzoeken).toContain("GET /api/potjes/1");
  anna.stop();
});

describe("de app op de achtergrond", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    zetInBeeld(true);
    vi.useRealTimers();
  });
  const even = () => vi.advanceTimersByTimeAsync(50);
  const uur = () => vi.advanceTimersByTimeAsync(3_600_000);

  /** De Speler aan de beurt (plek 1) doet een Zet, vanaf zijn eigen telefoon. */
  async function annaZet() {
    const p = server.potjes[0];
    const van = Array.from(p.game.stand()).findIndex((v, i) => v === 0 && p.game.geldige_bestemmingen(i).length > 0);
    const naar = p.game.geldige_bestemmingen(van)[0];
    await server.fetch(`/api/potjes/1/zetten`, { method: "POST", headers: { Authorization: "Bearer sleutel1" }, body: JSON.stringify({ van, naar }) });
  }

  test("de verbinding gaat dicht en een uur lang vraagt de app niets; terug in beeld ziet de Speler de gemiste Zet en het gemiste Bericht", async () => {
    const p = server.maakPotje([1, 2], 2);
    const alle: Bericht[] = [];
    const verbonden: boolean[] = [];
    const standen: Stand[] = [];
    const stop = volgPotje("sleutel2", 1, {
      opStand: (s) => standen.push(s),
      opVerbonden: (ok) => verbonden.push(ok),
      opFout: () => {},
      opBerichten: (l) => alle.push(...l),
    });
    await even();
    expect(p.luisteraars.size).toBe(1);

    zetInBeeld(false);
    expect(p.luisteraars.size).toBe(0);
    server.verzoeken.length = 0;
    await uur();
    expect(server.verzoeken).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);

    await annaZet();
    server.berichtVan(p, 1, "Hi Ben");
    server.verzoeken.length = 0;
    zetInBeeld(true);
    await even();
    // Meteen verbonden, zonder eerst de stand apart op te halen.
    expect(server.verzoeken).toEqual(["WS /api/potjes/1/live", "GET /api/potjes/1/berichten"]);
    expect(standen.at(-1)?.versie).toBe(1);
    expect(alle.map((b) => b.tekst)).toEqual(["Hi Ben"]);
    // Nooit "verbinding weg": de app sloot hem zelf.
    expect(verbonden).toEqual([true, true]);
    stop();
  });

  test("snel weg en terug laat één verbinding over", async () => {
    const p = server.maakPotje([1, 2], 2);
    const anna = volg("sleutel1");
    await even();
    for (let i = 0; i < 5; i++) {
      zetInBeeld(false);
      zetInBeeld(true);
    }
    await even();
    expect(p.luisteraars.size).toBe(1);
    for (let i = 0; i < 5; i++) {
      zetInBeeld(false);
      await vi.advanceTimersByTimeAsync(0);
      zetInBeeld(true);
      await vi.advanceTimersByTimeAsync(0);
    }
    await even();
    expect(p.luisteraars.size).toBe(1);
    expect(anna.verbonden).not.toContain(false);
    // De verbinding die overbleef, werkt.
    await annaZet();
    await even();
    expect(anna.standen.at(-1)?.versie).toBe(1);
    anna.stop();
    await even();
    expect(p.luisteraars.size).toBe(0);
  });

  test("weg terwijl de verbinding nog opengaat: hij meldt zich niet meer aan", async () => {
    const p = server.maakPotje([1, 2], 2);
    const verstuurd: string[] = [];
    const sockets: { onopen: ((e: Event) => void) | null; dicht: number }[] = [];
    // Een verbinding die, tegen de regels in, na het sluiten toch nog opengaat.
    vi.stubGlobal(
      "WebSocket",
      class {
        onopen: ((e: Event) => void) | null = null;
        dicht = 0;
        constructor() {
          sockets.push(this);
        }
        send(t: string) {
          verstuurd.push(t);
        }
        close() {
          this.dicht++;
        }
      },
    );
    const anna = volg("sleutel1");
    zetInBeeld(false);
    expect(sockets[0].dicht).toBe(1);
    sockets[0].onopen?.(new Event("open"));
    expect(sockets[0].dicht).toBe(2);
    await uur();
    expect(verstuurd).toEqual([]);
    expect(sockets).toHaveLength(1);
    expect(p.luisteraars.size).toBe(0);
    anna.stop();
  });

  test("een Potje openen op de achtergrond wacht tot de app in beeld is", async () => {
    const p = server.maakPotje([1, 2], 2);
    zetInBeeld(false);
    const anna = volg("sleutel1");
    await uur();
    expect(server.verzoeken).toEqual([]);
    zetInBeeld(true);
    await even();
    expect(p.luisteraars.size).toBe(1);
    anna.stop();
  });

  test.each([
    ["weer internet", () => window.dispatchEvent(new Event("online"))],
    ["weer in beeld", () => (zetInBeeld(false), zetInBeeld(true))],
  ])("%s: de app wacht de lange terugval niet af", async (_naam, wek) => {
    const p = server.maakPotje([1, 2], 2);
    const anna = volg("sleutel1", 1, [60_000]);
    await even();
    server.verbreek(p);
    await even();
    expect(anna.verbonden).toEqual([true, false]);
    expect(p.luisteraars.size).toBe(0);
    wek();
    await even();
    expect(anna.verbonden).toEqual([true, false, true]);
    expect(p.luisteraars.size).toBe(1);
    // De oude wachttijd is echt weg: er komt geen tweede verbinding bij.
    await vi.advanceTimersByTimeAsync(70_000);
    expect(server.verzoeken.filter((v) => v.startsWith("WS "))).toHaveLength(2);
    anna.stop();
  });

  test("op de achtergrond probeert een weggevallen verbinding het niet opnieuw, ook niet als er weer internet is", async () => {
    const p = server.maakPotje([1, 2], 2);
    const anna = volg("sleutel1");
    await even();
    server.verbreek(p);
    zetInBeeld(false);
    server.verzoeken.length = 0;
    window.dispatchEvent(new Event("online"));
    await uur();
    expect(server.verzoeken).toEqual([]);
    anna.stop();
  });

  test("na stoppen doen beeld en internet niets meer", async () => {
    server.maakPotje([1, 2], 2);
    const anna = volg("sleutel1");
    await even();
    anna.stop();
    await even();
    server.verzoeken.length = 0;
    zetInBeeld(false);
    zetInBeeld(true);
    window.dispatchEvent(new Event("online"));
    await uur();
    expect(server.verzoeken).toEqual([]);
  });
});
