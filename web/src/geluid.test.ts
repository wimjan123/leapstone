// Taak 158: geluid bij Zetten en Sprongen.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { zetInBeeld } from "./test-zicht";
import type { Beweging } from "./spelers";

/** Een nepbrowser-audio die elke toon onthoudt: begin-Hz, hoe hard (piek) en hoe lang. */
type Toon = { hz: number; piek: number; duur: number };
let tonen: Toon[];
let sessie: { type: string } | undefined;

class NepContext {
  static laatste: NepContext;
  state = "running";
  currentTime = 0;
  destination = {};
  constructor() {
    nepContexten++;
    NepContext.laatste = this;
  }
  resume = vi.fn(async (): Promise<void> => void (this.state = "running"));
  suspend = vi.fn(async (): Promise<void> => void (this.state = "suspended"));
  createGain() {
    const piek = { v: 0 };
    return {
      gain: {
        setValueAtTime() {},
        exponentialRampToValueAtTime: (v: number) => (piek.v = Math.max(piek.v, v)),
      },
      connect() {},
      piek,
    };
  }
  createOscillator() {
    const o = {
      type: "sine",
      hz: 0,
      frequency: { setValueAtTime: (v: number) => (o.hz = v), exponentialRampToValueAtTime() {} },
      connect: (g: { piek: { v: number } }) => (o.g = g),
      g: undefined as undefined | { piek: { v: number } },
      start: (t: number) => (o.t0 = t),
      stop: (t: number) => tonen.push({ hz: o.hz, piek: o.g?.piek.v ?? 0, duur: t - o.t0 }),
      t0: 0,
    };
    return o;
  }
}
let nepContexten = 0;

async function laad() {
  vi.resetModules();
  return await import("./geluid");
}

function beweging(hups: number): Beweging {
  const pad = Array.from({ length: hups + 1 }, (_, i) => ({ x: 2 * (hups - i), y: 0 }));
  return { naar: 9, vakken: pad.map((_, i) => i), pad, sprong: hups > 0 && true };
}

beforeEach(() => {
  tonen = [];
  nepContexten = 0;
  sessie = { type: "auto" };
  localStorage.clear();
  vi.stubGlobal("AudioContext", NepContext);
  vi.stubGlobal("navigator", { ...navigator, audioSession: sessie });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

test("elke gebeurtenis speelt het juiste geluid", { timeout: 30000 }, async () => {
  const g = await laad();
  g.meld({ soort: "stap" });
  g.meld({ soort: "sprong", nummer: 0 });
  g.meld({ soort: "terug" });
  g.meld({ soort: "winst" });
  // stap, sprong, terug (één toon elk) en winst (drie tonen)
  expect(tonen).toHaveLength(6);
  const [stap, sprong, terug, ...winst] = tonen;
  expect(stap.hz).toBeLessThan(sprong.hz);
  expect(terug.hz).toBeLessThan(stap.hz); // zacht en laag
  expect(terug.duur).toBeGreaterThan(stap.duur);
  expect(winst.map((w) => w.hz)).toEqual([...winst.map((w) => w.hz)].sort((a, b) => a - b));
  // Geen geluid langer dan een halve seconde en niet hard.
  for (const k of [stap, sprong, terug, ...winst]) expect(k.duur).toBeLessThan(0.5);
  for (const k of tonen) expect(k.piek).toBeLessThanOrEqual(0.35);
});

test("Sprongen in één Zet lopen op in toonhoogte", async () => {
  const g = await laad();
  for (let n = 0; n < 4; n++) g.meld({ soort: "sprong", nummer: n });
  const hz = tonen.map((t) => t.hz);
  expect(hz).toEqual([...hz].sort((a, b) => a - b));
  expect(new Set(hz).size).toBe(4);
});

test("een Zet met drie Sprongen van een tegenstander klinkt als drie oplopende klikken, zachter", async () => {
  const g = await laad();
  g.meldBeweging(beweging(3), { tegenstander: true });
  await vi.advanceTimersByTimeAsync(2000);
  expect(tonen).toHaveLength(3);
  expect(tonen[0].hz).toBeLessThan(tonen[1].hz);
  expect(tonen[1].hz).toBeLessThan(tonen[2].hz);
  tonen.length = 0;
  g.meldBeweging(beweging(3), { tegenstander: false });
  await vi.advanceTimersByTimeAsync(2000);
  expect(tonen[0].piek).toBeGreaterThan(0);
  const eigen = tonen[0].piek;
  tonen.length = 0;
  g.meldBeweging(beweging(3), { tegenstander: true });
  await vi.advanceTimersByTimeAsync(2000);
  expect(tonen[0].piek).toBeLessThan(eigen);
});

test("een stap geeft één tik", async () => {
  const g = await laad();
  g.meldBeweging({ naar: 1, vakken: [0, 1], pad: [{ x: -1, y: 0 }, { x: 0, y: 0 }], sprong: false });
  expect(tonen).toHaveLength(1);
});

test("een Steen die terugrolt, geeft het zachte lage geluid", async () => {
  const g = await laad();
  const mis = vi.fn();
  const { voerUit: uit } = await import("./tikken");
  uit({ soort: "zet", vak: 5 }, { optik: () => false, gekozen: 2, mis });
  expect(mis).toHaveBeenCalledWith(2, 5);
  expect(tonen).toHaveLength(1);
  expect(tonen[0].hz).toBeLessThan(150);
  expect(g.klanken({ soort: "terug" })[0].duur).toBeGreaterThan(0.2);
});

test("Sound uit speelt niets, ook na herladen", async () => {
  let g = await laad();
  g.zetGeluid(false);
  g.meld({ soort: "stap" });
  expect(tonen).toHaveLength(0);
  // Herladen: een nieuwe module leest de instelling van het toestel.
  g = await laad();
  expect(g.geluidAan()).toBe(false);
  g.meld({ soort: "sprong", nummer: 2 });
  g.meld({ soort: "winst" });
  expect(tonen).toHaveLength(0);
  g.zetGeluid(true);
  g.meld({ soort: "stap" });
  expect(tonen).toHaveLength(1);
  g = await laad();
  expect(g.geluidAan()).toBe(true);
});

test("niets op de achtergrond", async () => {
  const g = await laad();
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  g.meld({ soort: "stap" });
  expect(tonen).toHaveLength(0);
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  g.meld({ soort: "stap" });
  expect(tonen).toHaveLength(1);
});

test("iPhone: de audiosessie staat op ambient, zodat de stilschakelaar telt", async () => {
  const g = await laad();
  g.meld({ soort: "stap" });
  expect(sessie?.type).toBe("ambient");
});

test("trillen kan zich later aansluiten op dezelfde gebeurtenissen", async () => {
  const g = await laad();
  const gezien: string[] = [];
  const stop = g.opGebeurtenis((e) => gezien.push(e.soort));
  g.meld({ soort: "stap" });
  g.meld({ soort: "winst" });
  stop();
  g.meld({ soort: "terug" });
  expect(gezien).toEqual(["stap", "winst"]);
});

describe("de audio gaat uit als het stil is", () => {
  const stap = { soort: "stap" } as const;

  test("drie seconden na het laatste geluid; het volgende geluid zet hem weer aan", async () => {
    const g = await laad();
    g.meld(stap);
    const ctx = NepContext.laatste;
    await vi.advanceTimersByTimeAsync(g.STIL_NA_MS);
    expect(ctx.state).toBe("running");
    await vi.advanceTimersByTimeAsync(200);
    expect(ctx.state).toBe("suspended");
    g.meld(stap);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.state).toBe("running");
    expect(tonen).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(g.STIL_NA_MS + 200);
    expect(ctx.state).toBe("suspended");
    expect(ctx.suspend).toHaveBeenCalledTimes(2);
  });

  test("blijft aan tijdens een lange reeks Sprongen en telt pas vanaf de laatste", async () => {
    const g = await laad();
    g.meldBeweging(beweging(20));
    const ctx = NepContext.laatste;
    const { HUP_MS } = await import("./spelers");
    await vi.advanceTimersByTimeAsync(19 * HUP_MS + g.STIL_NA_MS);
    expect(tonen).toHaveLength(20);
    expect(ctx.suspend).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
  });

  test("een aanraking maakt de audio klaar en begint de drie seconden opnieuw", async () => {
    const g = await laad();
    document.dispatchEvent(new Event("pointerdown"));
    const ctx = NepContext.laatste;
    await vi.advanceTimersByTimeAsync(g.STIL_NA_MS - 100);
    document.dispatchEvent(new Event("pointerdown"));
    await vi.advanceTimersByTimeAsync(g.STIL_NA_MS - 100);
    expect(ctx.state).toBe("running");
    await vi.advanceTimersByTimeAsync(200);
    expect(ctx.state).toBe("suspended");
  });

  test("alleen trillen zet de audio niet aan", async () => {
    const g = await laad();
    g.meld({ soort: "beurt" });
    expect(nepContexten).toBe(0);
  });

  test("terug in beeld blijft de audio uit tot er iets te horen is", async () => {
    const g = await laad();
    g.meld(stap);
    const ctx = NepContext.laatste;
    ctx.currentTime = 1;
    zetInBeeld(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.state).toBe("suspended");
    zetInBeeld(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ctx.resume).not.toHaveBeenCalled();
    g.meld(stap);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.state).toBe("running");
  });

  test("iPhone: na een telefoontje (interrupted) klinkt het volgende geluid weer", async () => {
    const g = await laad();
    g.meld(stap);
    const ctx = NepContext.laatste;
    ctx.state = "interrupted";
    g.meld(stap);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe("running");
  });

  test("aanzetten dat pas doorkomt als de app al weg is, gaat meteen weer uit", async () => {
    const g = await laad();
    g.meld(stap);
    const ctx = NepContext.laatste;
    ctx.state = "suspended";
    let door = () => {};
    ctx.resume.mockImplementationOnce(() => new Promise<void>((k) => (door = () => ((ctx.state = "running"), k()))));
    g.meld(stap);
    zetInBeeld(false);
    door();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.state).toBe("suspended");
  });

  test("een geluid terwijl het uitzetten nog bezig is, zet de audio weer aan", async () => {
    const g = await laad();
    g.meld(stap);
    const ctx = NepContext.laatste;
    // Uitzetten duurt even: `state` blijft zolang op running staan.
    ctx.suspend.mockImplementationOnce(() => new Promise<void>(() => {}));
    await vi.advanceTimersByTimeAsync(g.STIL_NA_MS + 200);
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    g.meld(stap);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
  });
});
