import type { Bord3d } from "./bord3d";
import { laadOmgeving } from "./omgevingGeperst";

declare const __HALMA_APP__: boolean;

/** De plaatjes van het lakbord (`web/scripts/bak-bord3d`), op naam: `ster_kleur`, `omgeving_glans` ... */
const PLAATJES: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>("./bord3d/halma_bord3d-*.{avif,bin}", { query: "?url", import: "default", eager: true })).map(
    ([pad, url]) => [pad.replace(/^.*halma_bord3d-/, "").replace(/\.\w+$/, ""), url],
  ),
);
/** Zijde van een omgevingskaart (zie `omgeving.mjs`). */
const OMGEVING_MAAT: Record<string, number> = { omgeving_glans: 128, omgeving_licht: 32 };

/** Een gelezen plaatje: maat en beeldpunten (RGBA, of de inhoud van een `.bin`). Leeg (maat 0): lezen mislukt, het bord kiest een effen kleur. */
type Plaatje = { breedte: number; hoogte: number; data: Uint8Array };

/** De plaatjes die elk bord nodig heeft, en die van één speelveld. */
const ALGEMEEN = ["tafel_kleur", "tafel_normaal", "tafel_ruw", "rand_kleur", "rand_normaal", "beslag_kleur", "beslag_normaal", "omgeving_glans", "omgeving_licht"];
const veld = (vorm: "ster" | "vierkant") => ["kleur", "normaal", "orm"].map((n) => `${vorm}_${n}`);

/** Eén lezer voor de hele levensduur van Bevy, ook als twee bordwissels elkaar inhalen. */
export function maakPlaatjesLader(gestart: Promise<Pick<Bord3d, "zet_plaatje">>) {
  let doek: HTMLCanvasElement | OffscreenCanvas | undefined;
  let vrij = Promise.resolve();
  let actief: boolean | undefined;
  let ronde = 0;

  async function uitpakken(blob: Blob): Promise<Plaatje> {
    // Normaal- en glanskaarten bevatten getallen. Laat de browser geen kleuren omrekenen.
    const beeld = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const { width: b, height: h } = beeld;
    let g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    try {
      doek ??= typeof OffscreenCanvas === "undefined" ? document.createElement("canvas") : new OffscreenCanvas(0, 0);
      doek.width = b;
      doek.height = h;
      g = doek.getContext("2d", { willReadFrequently: true }) as typeof g;
      g.drawImage(beeld, 0, 0);
    } finally {
      beeld.close();
    }
    const data = g.getImageData(0, 0, b, h).data;
    return { breedte: b, hoogte: h, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  }

  async function leesPlaatje(naam: string): Promise<Plaatje> {
    try {
      const url = PLAATJES[naam];
      if (!url) throw new Error(`no image ${naam}`);
      if (naam in OMGEVING_MAAT) {
        const maat = OMGEVING_MAAT[naam];
        const xz = import.meta.env.PROD && !__HALMA_APP__ ? `${url}.xz` : undefined;
        return { breedte: maat, hoogte: maat, data: await laadOmgeving(url, xz) };
      }
      const antwoord = await fetch(url);
      if (!antwoord.ok) throw new Error(`${antwoord.status}`);
      // Haal de bestanden tegelijk op, maar houd hooguit één uitgepakte bitmap naast het doek.
      const blob = await antwoord.blob();
      const beurt = vrij.then(() => uitpakken(blob));
      vrij = beurt.then(() => {}, () => {});
      return await beurt;
    } catch {
      return { breedte: 0, hoogte: 0, data: new Uint8Array() };
    }
  }

  return async function wissel(vierkant: boolean) {
    if (actief === vierkant) return;
    const namen = veld(vierkant ? "vierkant" : "ster");
    if (actief === undefined) namen.unshift(...ALGEMEEN);
    actief = vierkant;
    const nu = ++ronde;
    try {
      await Promise.all(namen.map(async (naam) => {
        const { breedte, hoogte, data } = await leesPlaatje(naam);
        try {
          const bord = await gestart;
          if (nu === ronde || ALGEMEEN.includes(naam)) bord.zet_plaatje(naam, breedte, hoogte, data);
        } catch {
          // Het bord is gestopt of de WebAssembly kon niet starten.
        }
      }));
    } finally {
      if (doek) doek.width = doek.height = 0;
    }
  };
}
