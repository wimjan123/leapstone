import { afterEach, expect, it, vi } from "vitest";
import { maakPlaatjesLader } from "./bordplaatjes";

afterEach(() => vi.unstubAllGlobals());

function lezer() {
  const zet_plaatje = vi.fn((_naam: string, _b: number, _h: number, _data: Uint8Array) => {});
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true, blob: async () => new Blob(), arrayBuffer: async () => new ArrayBuffer(4),
  })));
  const doeken: { width: number; height: number }[] = [];
  const lees = vi.fn(() => ({ data: new Uint8ClampedArray([1, 2, 3, 255]) }));
  vi.stubGlobal("OffscreenCanvas", class {
    width = 0;
    height = 0;
    constructor() { doeken.push(this); }
    getContext() { return { drawImage() {}, getImageData: lees }; }
  });
  let open = 0, piek = 0;
  vi.stubGlobal("createImageBitmap", vi.fn(async () => {
    piek = Math.max(piek, ++open);
    return { width: 1, height: 1, close() { open--; } };
  }));
  return {
    wissel: maakPlaatjesLader(Promise.resolve({ zet_plaatje })),
    zet_plaatje, doeken, lees, geheugen: () => ({ open, piek }),
    namen: () => zet_plaatje.mock.calls.map(([naam]) => naam).sort(),
  };
}

it("stuurt alleen bij een bordwissel de drie veldplaatjes opnieuw, ook op de terugweg", async () => {
  const { wissel, zet_plaatje, namen } = lezer();
  await wissel(false);
  const ster = namen().filter((naam) => naam.startsWith("ster_"));
  expect(ster).toHaveLength(3);
  zet_plaatje.mockClear();
  await wissel(false);
  expect(namen()).toEqual([]);
  await wissel(true);
  expect(namen()).toEqual(["vierkant_kleur", "vierkant_normaal", "vierkant_orm"]);
  zet_plaatje.mockClear();
  await wissel(false);
  expect(namen()).toEqual(ster);
});

it("laat bij ingehaalde wissels de tafel door en stuurt alleen het laatste veld", async () => {
  const { wissel, namen, doeken, geheugen } = lezer();
  await Promise.all([wissel(false), wissel(true), wissel(false)]);
  expect(namen()).toContain("tafel_kleur");
  expect(namen().filter((n) => /^(ster|vierkant)_/.test(n))).toEqual(["ster_kleur", "ster_normaal", "ster_orm"]);
  expect(doeken).toHaveLength(1);
  expect(doeken[0]).toMatchObject({ width: 0, height: 0 });
  expect(geheugen()).toEqual({ open: 0, piek: 1 });
});

it("sluit ook bij een leesfout de bitmap en gaat verder met het volgende plaatje", async () => {
  const { wissel, zet_plaatje, lees, geheugen, doeken } = lezer();
  await wissel(false);
  zet_plaatje.mockClear();
  lees.mockImplementationOnce(() => { throw new Error("geen beeldpunten"); });
  await wissel(true);
  expect(zet_plaatje.mock.calls.map(([, , , data]) => data.length).sort()).toEqual([0, 4, 4]);
  expect(geheugen()).toEqual({ open: 0, piek: 1 });
  expect(doeken[0]).toMatchObject({ width: 0, height: 0 });
});
