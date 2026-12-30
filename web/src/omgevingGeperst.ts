/**
 * Omgevingskaarten van het 3D-bord (`omgeving_glans.bin`, `omgeving_licht.bin`, RGB9E5: 4 bytes per beeldpunt).
 * Voor het web perst de build (vite.config.ts) ze verliesvrij met byte-transpositie + delta + xz (ongeveer 159 kB kleiner).
 * Na het eerste bezoek staat het uitgepakte `.bin`-bestand in CacheStorage (`bord3d`) onder `url`, zodat een volgend
 * bezoek zonder `xz-decompress` laadt. Lukt iets niet, dan valt het terug op het gewone `.bin`.
 */
import { ontpakXz, openBord3dCache } from "./wasmGeperst";

type Haal = (url: string) => Promise<Response>;
type Ontpak = (bron: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array>;

/** Verliesvrije voorbewerking voor compressie: 4 byte-vlakken (RGB9E5) met delta per vlak. */
export function codeerOmgeving(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const n = raw.length >>> 2;
  const uit = new Uint8Array(raw.length);
  for (let p = 0; p < 4; p++) {
    const off = p * n;
    let vorig = 0;
    for (let i = 0; i < n; i++) {
      const b = raw[(i << 2) + p];
      uit[off + i] = (b - vorig) & 0xff;
      vorig = b;
    }
  }
  return uit;
}

/** Omgekeerde van `codeerOmgeving`: herstelt exact de oorspronkelijke RGB9E5-bytes. */
export function decodeerOmgeving(gecodeerd: Uint8Array): Uint8Array<ArrayBuffer> {
  const n = gecodeerd.length >>> 2;
  const uit = new Uint8Array(gecodeerd.length);
  for (let p = 0; p < 4; p++) {
    const off = p * n;
    let som = 0;
    for (let i = 0; i < n; i++) {
      som = (som + gecodeerd[off + i]) & 0xff;
      uit[(i << 2) + p] = som;
    }
  }
  return uit;
}

function padVan(url: string): string {
  const basis = typeof location !== "undefined" && location.href ? location.href : "http://localhost/";
  try {
    return new URL(url, basis).pathname;
  } catch {
    return url;
  }
}

/** Ruimt oudere gehashte kopieën van dezelfde omgevingskaart op uit de cache. */
async function ruimOudeOmgevingOp(cache: Cache, huidigeUrl: string): Promise<void> {
  const huidigPad = padVan(huidigeUrl);
  const m = huidigPad.match(/^(.*\/halma_bord3d-omgeving_[a-z]+)-[^/]+\.bin$/);
  if (!m) return;
  const voorvoegsel = `${m[1]}-`;
  const sleutels = await cache.keys();
  await Promise.all(
    sleutels
      .filter((req) => {
        const pad = padVan(req.url);
        return pad.startsWith(voorvoegsel) && (pad.endsWith(".bin") || pad.endsWith(".bin.xz")) && pad !== huidigPad;
      })
      .map((req) => cache.delete(req)),
  );
}

/** Haalt een omgevingskaart op: eerst CacheStorage, dan `.bin.xz` (uitpakken + decoderen + cachen), anders `.bin`. */
export async function laadOmgeving(
  url: string,
  xzUrl: string | undefined,
  haal: Haal = (u) => fetch(u),
  ontpak: Ontpak = ontpakXz,
): Promise<Uint8Array> {
  if (xzUrl) {
    const cache = await openBord3dCache();
    if (cache) {
      try {
        const uitCache = await cache.match(url);
        if (uitCache?.ok) return new Uint8Array(await uitCache.arrayBuffer());
      } catch {
        void cache.delete(url).catch(() => {});
      }
    }

    try {
      const antwoord = await haal(xzUrl);
      if (antwoord.ok && antwoord.body && !(antwoord.headers.get("content-type") ?? "").includes("html")) {
        const uitgepakt = new Uint8Array(await new Response(ontpak(antwoord.body)).arrayBuffer());
        if (uitgepakt.length > 0 && (uitgepakt.length & 3) === 0) {
          const data = decodeerOmgeving(uitgepakt);
          if (cache) {
            const kopie = data.slice();
            void cache
              .put(url, new Response(kopie, { headers: { "content-type": "application/octet-stream" } }))
              .then(() => ruimOudeOmgevingOp(cache, url))
              .catch(() => {});
          }
          return data;
        }
      }
    } catch {
      // Door naar het gewone `.bin`-bestand.
    }
  }

  const antwoord = await haal(url);
  if (!antwoord.ok) throw new Error(`${antwoord.status}`);
  return new Uint8Array(await antwoord.arrayBuffer());
}
