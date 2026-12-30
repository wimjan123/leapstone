/**
 * De WebAssembly van het 3D-bord komt als `.wasm.xz` binnen (ongeveer 3,2 MB tegen 4,7 MB die Cloudflare zelf
 * overhoudt: het perst `.wasm` alleen met zstd niveau 3, en `.xz` niet nog eens). De browser pakt hem uit terwijl hij binnenkomt
 * en vertaalt hem meteen (`instantiateStreaming`). Geen eigen `Content-Encoding`: dat kan op Cloudflare Workers niet.
 * Na het eerste bezoek staat het uitgepakte `.wasm` in CacheStorage (`bord3d`) onder `gewoonUrl`: bij een volgend bezoek
 * gaat die echte cache-Response rechtstreeks naar `start`, zonder `xz-decompress` en met de gecompileerde WebAssembly-cache van V8.
 * Lukt iets niet (geen `.xz` op de server, een browser zonder streams, een afgebroken download), dan komt het gewone `.wasm`.
 */

type Haal = (url: string) => Promise<Response>;
type Ontpak = (bron: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array>;
type Start = (invoer: Response | Promise<Response>) => Promise<unknown>;

export const BORD3D_CACHE = "bord3d";

/** De uitpakker is een eigen stuk JavaScript (met kleine WebAssembly erin): alleen halen als de `.xz` echt komt. */
export const ontpakXz: Ontpak = (bron) => {
  const uit = new TransformStream<Uint8Array, Uint8Array>();
  void import("xz-decompress").then(
    ({ XzReadableStream }) => new XzReadableStream(bron).pipeTo(uit.writable),
    (fout) => uit.writable.abort(fout),
  );
  return uit.readable;
};

/** Opent de cache van het 3D-bord, of `null` als CacheStorage ontbreekt of weigert. */
export async function openBord3dCache(): Promise<Cache | null> {
  try {
    return typeof caches !== "undefined" ? await caches.open(BORD3D_CACHE) : null;
  } catch {
    return null;
  }
}

function padVan(url: string): string {
  const basis = typeof location !== "undefined" && location.href ? location.href : "http://localhost/";
  try {
    return new URL(url, basis).pathname;
  } catch {
    return url;
  }
}

/** Ruimt oude versies van `halma_bord3d_bg-*.wasm` (en oude `.wasm.xz`) op uit de cache. */
async function ruimOudeWasmOp(cache: Cache, huidigeUrl: string): Promise<void> {
  const huidigPad = padVan(huidigeUrl);
  const sleutels = await cache.keys();
  await Promise.all(
    sleutels
      .filter((req) => {
        const pad = padVan(req.url);
        return /\/halma_bord3d_bg-[^/]+\.wasm(\.xz)?$/.test(pad) && pad !== huidigPad;
      })
      .map((req) => cache.delete(req)),
  );
}

/**
 * Start de WebAssembly via `start` (wasm-bindgen: `m.default`). `xzUrl` leeg (de app, een dev-server): meteen het gewone bestand.
 * `haal` en `ontpak` zijn er voor de test.
 */
export async function startWasm(
  start: Start,
  xzUrl: string | undefined,
  gewoonUrl: string,
  haal: Haal = (u) => fetch(u),
  ontpak: Ontpak = ontpakXz,
  /** Het bestand is helemaal binnen: de lijn is vrij, het vertalen loopt nog. */
  binnen: () => void = () => {},
): Promise<void> {
  let gemeld = false;
  const meldBinnen = () => {
    if (gemeld) return;
    gemeld = true;
    binnen();
  };

  if (xzUrl) {
    const cache = await openBord3dCache();
    // Eerst de uitgepakte kopie uit de cache: geen LZMA2, geen import van xz-decompress, en V8 hergebruikt de gecompileerde code.
    if (cache) {
      try {
        const uitCache = await cache.match(gewoonUrl);
        if (uitCache?.ok) {
          meldBinnen();
          await start(uitCache);
          return;
        }
      } catch {
        // Cache-invoer kapot of onleesbaar: verwijder hem en ga door naar het netwerk.
        void cache.delete(gewoonUrl).catch(() => {});
      }
    }

    try {
      const antwoord = await haal(xzUrl);
      // Een 404-pagina of een andere vorm dan een bestand is geen xz: dan het gewone bestand.
      if (antwoord.ok && antwoord.body && !(antwoord.headers.get("content-type") ?? "").includes("html")) {
        const geteld = antwoord.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: meldBinnen }));
        const uitgepakt = ontpak(geteld);
        let voorStart = uitgepakt;
        let bufferBel: Promise<ArrayBuffer | null> | null = null;
        if (cache) {
          // Tak 1 stroomt rechtstreeks naar `start`; tak 2 buffert intussen om het uitgepakte `.wasm` op te slaan.
          const [voorWasm, voorCache] = uitgepakt.tee();
          voorStart = voorWasm;
          bufferBel = new Response(voorCache).arrayBuffer().catch(() => null);
        }
        // `instantiateStreaming` eist dit type op de Response.
        const wasm = new Response(voorStart, { headers: { "content-type": "application/wasm" } });
        await start(wasm);
        if (cache && bufferBel) {
          void bufferBel
            .then(async (buf) => {
              if (!buf) return;
              await cache.put(gewoonUrl, new Response(buf, { headers: { "content-type": "application/wasm" } }));
              await ruimOudeWasmOp(cache, gewoonUrl);
            })
            .catch(() => {});
        }
        return;
      }
    } catch {
      // Door naar het gewone bestand.
    }
  }

  const antwoord = await haal(gewoonUrl);
  if (antwoord.ok && antwoord.body) {
    const geteld = antwoord.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: meldBinnen }));
    const headers = new Headers(antwoord.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/wasm");
    await start(new Response(geteld, { status: antwoord.status, statusText: antwoord.statusText, headers }));
    return;
  }
  await start(antwoord);
  meldBinnen();
}
