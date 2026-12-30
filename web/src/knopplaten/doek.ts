/**
 * Het tekenvlak voor de platen: een Canvas 2D in de browser (OffscreenCanvas, of een gewoon canvas), en in de tests
 * een canvas van Node (zetDoekMaker). De module weet niet welke; ze vraagt alleen een vlak en leest daarna de beeldpunten.
 */
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Doek = { ctx: Ctx; beeldpunten: () => Uint8ClampedArray };
export type DoekMaker = (breedte: number, hoogte: number) => Doek;

// Het bakken van één plaat is synchroon. getImageData geeft steeds een zelfstandige buffer.
let tekenvlak: HTMLCanvasElement | OffscreenCanvas | undefined;
const browserDoek: DoekMaker = (breedte, hoogte) => {
  const c = tekenvlak ??= typeof OffscreenCanvas === "undefined" ? document.createElement("canvas") : new OffscreenCanvas(0, 0);
  c.width = breedte;
  c.height = hoogte;
  const ctx = c.getContext("2d", { willReadFrequently: true }) as Ctx | null;
  if (!ctx) throw new Error("Canvas 2D is niet beschikbaar");
  return {
    ctx,
    beeldpunten() {
      try {
        return ctx.getImageData(0, 0, breedte, hoogte).data;
      } finally {
        c.width = c.height = 0;
      }
    },
  };
};

let maker: DoekMaker = browserDoek;
/** Voor tests: een ander tekenvlak (bijvoorbeeld uit @napi-rs/canvas). */
export function zetDoekMaker(m: DoekMaker | null) {
  maker = m ?? browserDoek;
}
export const maakDoek: DoekMaker = (b, h) => maker(b, h);
