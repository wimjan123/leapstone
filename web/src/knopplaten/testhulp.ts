// Alleen voor tests: een canvas en lettertypen van Node (@napi-rs/canvas), zodat de platen zonder browser te bakken zijn.
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import path from "node:path";
import manifest from "../assets/fonts/knop/letters.json";
import { zetDoekMaker, zetLetterLader, type Ctx } from "./index";
import { LATIJN, groepVoorTaal } from "./letterdata";

export function zetNodeOmgeving() {
  zetDoekMaker((b, h) => {
    const c = createCanvas(b, h);
    const ctx = c.getContext("2d");
    return { ctx: ctx as unknown as Ctx, beeldpunten: () => new Uint8ClampedArray(ctx.getImageData(0, 0, b, h).data) };
  });
  zetLetterLader(async (familie, url) => {
    const bestand = path.join(process.cwd(), url.split("?")[0]);
    if (!GlobalFonts.registerFromPath(bestand, familie)) throw new Error("Lettertype niet geladen: " + bestand);
  });
}

/** Tekens van een tekst die in geen enkel lettertype van deze taal zitten (spaties tellen niet). Een lege lijst is goed. */
export function ontbrekendeTekens(taal: string, tekst: string): string[] {
  const g = groepVoorTaal(taal);
  const sets = [(manifest as Record<string, string>)[g.id] ?? "", (manifest as Record<string, string>)[LATIJN.id] ?? ""];
  return [...new Set([...tekst].filter((ch) => ch.trim() !== "" && !sets.some((s) => s.includes(ch))))];
}
