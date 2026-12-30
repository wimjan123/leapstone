/**
 * Knopplaten in de taal van de Speler (taak 183, voorwerk voor de 3D-knoppen van uiterlijk 1b).
 * `bakKnoppen("ar")` geeft de beeldpunten (RGBA) en de maat van elke knop van het Startmenu en het Potje.
 * Het koppelen aan 3D-voorwerpen gebeurt in taak 178. Zie docs/bord3d.md, "Knopplaten".
 */
import { TALEN } from "../talen/register";
import { KNOPPEN, NAAMPLAAT, type KnopSpec } from "./knoppen";
import { laadLetters } from "./letters";
import { bakPlaatKlaar, type Plaat } from "./plaat";

export { BALK_KOP, KNOPPEN, MIJN_POTJES, NAAMPLAAT, PLAATMATEN, TITEL, JADE, POTJES_KNOP, LETTER_SLEUTELS, type BordTekening, type KnopSpec, type Pictogram, type Soort } from "./knoppen";
export { bakPlaat, bakPlaatKlaar, isRtl, STANDAARD_SCHAAL, type Plaat, type PlaatInvoer, type PlaatTekst } from "./plaat";
export { laadLetters, zetLetterLader } from "./letters";
export { zetDoekMaker, type Ctx } from "./doek";
export { pasTekst } from "./pas";

const tabellen = new Map<string, Promise<Record<string, string>>>();

/** De tabel van een taal, met het Engels als terugval voor een ontbrekende sleutel. Gecachet per taal. */
export function laadTabel(taal: string): Promise<Record<string, string>> {
  let p = tabellen.get(taal);
  if (!p) {
    p = (async () => {
      const en = (await TALEN.en.laad()).default;
      const info = TALEN[taal];
      if (!info || taal === "en") return en;
      return { ...en, ...(await info.laad()).default };
    })();
    p.catch(() => tabellen.delete(taal));
    tabellen.set(taal, p);
  }
  return p;
}

/** De teksten van een knop in een taal. `{n}` in de naamplaat wordt 1. */
export function knopTeksten(spec: KnopSpec, tabel: Record<string, string>): string[] {
  if (spec.teksten) return spec.teksten;
  return spec.sleutels.map((s) => (tabel[s] ?? s).replace(/\{n\}/g, "1"));
}

/** Bakt alle knoppen van het Startmenu en het Potje voor één taal, in de volgorde van KNOPPEN. Laadt de lettertypen één keer. */
export async function bakKnoppen(taal: string, opties: { schaal?: number; metNaamplaat?: boolean } = {}): Promise<Plaat[]> {
  return bakSpecs(taal, opties.metNaamplaat ? [...KNOPPEN, NAAMPLAAT] : KNOPPEN, opties.schaal);
}

/** Begrensde LRU-cache voor gebakken platen (maximaal 40 stuks, gewist bij taalwissel; slaat tijdplaten over). */
const MAX_PLAAT_CACHE = 40;
let cacheTaal = "";
const plaatCache = new Map<string, Plaat>();

/** Wist de platencache (voor tests). */
export function wisPlaatCache(): void {
  plaatCache.clear();
  cacheTaal = "";
}

/** Bakt de platen van een lijst knoppen (zie KnopSpec) voor één taal, in die volgorde. Laadt de lettertypen één keer. */
export async function bakSpecs(taal: string, lijst: readonly KnopSpec[], schaal?: number): Promise<Plaat[]> {
  const [tabel] = await Promise.all([laadTabel(taal), laadLetters(taal)]);
  if (taal !== cacheTaal) {
    plaatCache.clear();
    cacheTaal = taal;
  }
  return lijst.map((k) => {
    const teksten = knopTeksten(k, tabel);
    if (k.tijd !== undefined) {
      return bakPlaatKlaar({ soort: k.soort, taal, teksten, pictogrammen: k.pictogrammen, id: k.id, schaal, speler: k.speler, tijd: k.tijd, maat: k.maat, wissel: k.wissel, aan: k.aan, uit: k.uit, bord: k.bord });
    }
    const sleutel = JSON.stringify([k.id, k.soort, teksten, k.pictogrammen, schaal ?? null, k.speler ?? null, k.maat ?? null, k.wissel ?? false, k.aan ?? null, k.uit ?? false, k.bord ?? null]);
    const uitCache = plaatCache.get(sleutel);
    if (uitCache) {
      plaatCache.delete(sleutel);
      plaatCache.set(sleutel, uitCache);
      return uitCache;
    }
    const plaat = bakPlaatKlaar({ soort: k.soort, taal, teksten, pictogrammen: k.pictogrammen, id: k.id, schaal, speler: k.speler, maat: k.maat, wissel: k.wissel, aan: k.aan, uit: k.uit, bord: k.bord });
    if (plaatCache.size >= MAX_PLAAT_CACHE) {
      const oudste = plaatCache.keys().next().value;
      if (oudste !== undefined) plaatCache.delete(oudste);
    }
    plaatCache.set(sleutel, plaat);
    return plaat;
  });
}
