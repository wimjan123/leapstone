import { afterEach, describe, expect, it, vi } from "vitest";
import { BORD3D_CACHE, startWasm } from "./wasmGeperst";

const bestand = (status = 200, type = "application/x-xz", bytes = new Uint8Array([1, 2, 3])) =>
  new Response(bytes, { status, headers: { "content-type": type } });
const ontpak = (b: ReadableStream<Uint8Array>) => b;

/** Eenvoudige nep-CacheStorage in geheugen voor tests van de cache-laag. */
function nepCaches(begin: Record<string, Response> = {}) {
  const opslag = new Map<string, Response>(Object.entries(begin));
  const sleutel = (req: RequestInfo | URL) => {
    const s = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
    return new URL(s, "http://localhost").pathname;
  };
  const cache = {
    match: vi.fn(async (req: RequestInfo | URL) => opslag.get(sleutel(req))),
    put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
      opslag.set(sleutel(req), res);
    }),
    delete: vi.fn(async (req: RequestInfo | URL) => opslag.delete(sleutel(req))),
    keys: vi.fn(async () => [...opslag.keys()].map((p) => new Request(`http://localhost${p}`))),
  };
  const open = vi.fn(async (_naam: string) => cache as unknown as Cache);
  vi.stubGlobal("caches", { open });
  return { open, cache, opslag };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("startWasm", () => {
  it("pakt het xz-bestand en laat het gewone bestand dan met rust", async () => {
    const haal = vi.fn(async (_u: string) => bestand());
    const start = vi.fn(async (_r: Response | Promise<Response>) => {});
    await startWasm(start, "/a.wasm.xz", "/a.wasm", haal, ontpak);
    expect(haal).toHaveBeenCalledTimes(1);
    const r = start.mock.calls[0][0] as Response;
    expect(r.headers.get("content-type")).toBe("application/wasm");
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("geeft het gewone bestand zonder xz-adres (de app) en meldt binnen zodra de stroom klaar is", async () => {
    const haal = vi.fn(async (_u: string) => bestand(200, "application/wasm"));
    let binnenVoorEind = false;
    const binnen = vi.fn();
    const start = vi.fn(async (r: Response | Promise<Response>) => {
      const resp = await r;
      expect(new Uint8Array(await resp.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
      binnenVoorEind = binnen.mock.calls.length === 1;
    });
    await startWasm(start, undefined, "/a.wasm", haal, ontpak, binnen);
    expect(haal.mock.calls.map((c) => c[0])).toEqual(["/a.wasm"]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(binnenVoorEind).toBe(true);
    expect(binnen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["een 404", () => bestand(404, "text/html")],
    ["een pagina in plaats van een bestand", () => bestand(200, "text/html; charset=utf-8")],
  ])("valt terug op het gewone bestand bij %s", async (_naam, antwoord) => {
    const haal = vi.fn(async (u: string) => (u.endsWith(".xz") ? antwoord() : bestand(200, "application/wasm")));
    const start = vi.fn(async (_r: Response | Promise<Response>) => {});
    await startWasm(start, "/a.wasm.xz", "/a.wasm", haal, ontpak);
    expect(haal.mock.calls.map((c) => c[0])).toEqual(["/a.wasm.xz", "/a.wasm"]);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("valt terug als het netwerk of het uitpakken faalt", async () => {
    const haal = vi.fn(async (u: string) => {
      if (u.endsWith(".xz")) throw new Error("netwerk");
      return bestand(200, "application/wasm");
    });
    const start = vi.fn(async (_r: Response | Promise<Response>) => {});
    await startWasm(start, "/a.wasm.xz", "/a.wasm", haal, ontpak);
    expect(start).toHaveBeenCalledTimes(1);

    // Het uitpakken breekt af tijdens het vertalen: start gooit bij het xz-antwoord, en lukt daarna met het gewone bestand.
    const haal2 = vi.fn(async (_u: string) => bestand());
    const start2 = vi.fn(async (r: Response | Promise<Response>) => { if ((await r).headers.get("content-type") === "application/wasm" && start2.mock.calls.length === 1) throw new Error("kapot xz"); });
    await startWasm(start2, "/a.wasm.xz", "/a.wasm", haal2, ontpak);
    expect(haal2.mock.calls.map((c) => c[0])).toEqual(["/a.wasm.xz", "/a.wasm"]);
    expect(start2).toHaveBeenCalledTimes(2);
  });

  it("geeft bij een cache-treffer de echte CacheStorage-Response zonder fetch of ontpakken", async () => {
    const uitCache = bestand(200, "application/wasm", new Uint8Array([9, 8, 7]));
    const { open } = nepCaches({ "/assets/halma_bord3d_bg-ABC.wasm": uitCache });
    const haal = vi.fn(async () => bestand());
    const ontpakSpy = vi.fn(ontpak);
    const binnen = vi.fn();
    const start = vi.fn(async (_r: Response | Promise<Response>) => {});

    await startWasm(start, "/assets/halma_bord3d_bg-ABC.wasm.xz", "/assets/halma_bord3d_bg-ABC.wasm", haal, ontpakSpy, binnen);

    expect(open).toHaveBeenCalledWith(BORD3D_CACHE);
    expect(haal).not.toHaveBeenCalled();
    expect(ontpakSpy).not.toHaveBeenCalled();
    expect(binnen).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0][0]).toBe(uitCache);
  });

  it("slaat bij een koude start het uitgepakte wasm op via tee en ruimt oude versies op", async () => {
    const { cache, opslag } = nepCaches({
      "/assets/halma_bord3d_bg-OUD.wasm": bestand(200, "application/wasm"),
      "/assets/halma_bord3d_bg-OUD.wasm.xz": bestand(200, "application/x-xz"),
      "/assets/halma_bord3d-tafel_kleur.avif": bestand(200, "image/avif"),
    });
    const haal = vi.fn(async () => bestand(200, "application/x-xz", new Uint8Array([4, 5, 6, 7])));
    const start = vi.fn(async (r: Response | Promise<Response>) => {
      const resp = await r;
      expect(new Uint8Array(await resp.arrayBuffer())).toEqual(new Uint8Array([4, 5, 6, 7]));
    });

    await startWasm(start, "/assets/halma_bord3d_bg-NIEUW.wasm.xz", "/assets/halma_bord3d_bg-NIEUW.wasm", haal, ontpak);

    await vi.waitFor(() => expect(cache.put).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(opslag.has("/assets/halma_bord3d_bg-OUD.wasm")).toBe(false));
    expect(opslag.has("/assets/halma_bord3d_bg-OUD.wasm.xz")).toBe(false);
    expect(opslag.has("/assets/halma_bord3d-tafel_kleur.avif")).toBe(true);
    const bewaard = opslag.get("/assets/halma_bord3d_bg-NIEUW.wasm")!;
    expect(bewaard.headers.get("content-type")).toBe("application/wasm");
    expect(new Uint8Array(await bewaard.arrayBuffer())).toEqual(new Uint8Array([4, 5, 6, 7]));
  });

  it("werkt gewoon door als caches ontbreekt of een fout gooit", async () => {
    vi.stubGlobal("caches", undefined);
    const haal = vi.fn(async () => bestand());
    const start = vi.fn(async (r: Response | Promise<Response>) => {
      expect(new Uint8Array(await (await r).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    });
    await startWasm(start, "/assets/halma_bord3d_bg-X.wasm.xz", "/assets/halma_bord3d_bg-X.wasm", haal, ontpak);
    expect(start).toHaveBeenCalledTimes(1);

    vi.stubGlobal("caches", { open: vi.fn(async () => { throw new Error("verboden"); }) });
    await startWasm(start, "/assets/halma_bord3d_bg-X.wasm.xz", "/assets/halma_bord3d_bg-X.wasm", haal, ontpak);
    expect(start).toHaveBeenCalledTimes(2);
  });
});
