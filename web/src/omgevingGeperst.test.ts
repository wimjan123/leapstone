import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codeerOmgeving, decodeerOmgeving, laadOmgeving } from "./omgevingGeperst";

const ontpak = (b: ReadableStream<Uint8Array>) => b;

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
  vi.stubGlobal("caches", { open: vi.fn(async () => cache as unknown as Cache) });
  return { cache, opslag };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("omgevingGeperst", () => {
  it.each(["halma_bord3d-omgeving_glans.bin", "halma_bord3d-omgeving_licht.bin"])(
    "codeert en decodeert %s byte-voor-byte identiek",
    (naam) => {
      const origineel = new Uint8Array(readFileSync(`src/bord3d/${naam}`));
      const gecodeerd = codeerOmgeving(origineel);
      expect(gecodeerd.length).toBe(origineel.length);
      const hersteld = decodeerOmgeving(gecodeerd);
      expect(hersteld).toEqual(origineel);
    },
  );

  it("leest uit CacheStorage zonder netwerk of uitpakken bij een cache-treffer", async () => {
    const data = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
    nepCaches({ "/assets/halma_bord3d-omgeving_licht-A.bin": new Response(data) });
    const haal = vi.fn(async () => new Response(new Uint8Array()));
    const ontpakSpy = vi.fn(ontpak);

    const uit = await laadOmgeving("/assets/halma_bord3d-omgeving_licht-A.bin", "/assets/halma_bord3d-omgeving_licht-A.bin.xz", haal, ontpakSpy);
    expect(uit).toEqual(data);
    expect(haal).not.toHaveBeenCalled();
    expect(ontpakSpy).not.toHaveBeenCalled();
  });

  it("pakt .bin.xz uit, decodeert, bewaart het resultaat en ruimt oude versies op", async () => {
    const origineel = new Uint8Array([1, 2, 3, 4, 10, 20, 30, 40, 250, 251, 252, 253]);
    const gecodeerd = codeerOmgeving(origineel);
    const { cache, opslag } = nepCaches({
      "/assets/halma_bord3d-omgeving_glans-OUD.bin": new Response(new Uint8Array([9, 9, 9, 9])),
      "/assets/halma_bord3d-omgeving_licht-ANDERE.bin": new Response(new Uint8Array([8, 8, 8, 8])),
    });
    const haal = vi.fn(async () => new Response(gecodeerd, { status: 200, headers: { "content-type": "application/x-xz" } }));

    const uit = await laadOmgeving(
      "/assets/halma_bord3d-omgeving_glans-NIEUW.bin",
      "/assets/halma_bord3d-omgeving_glans-NIEUW.bin.xz",
      haal,
      ontpak,
    );
    expect(uit).toEqual(origineel);
    await vi.waitFor(() => expect(cache.put).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(opslag.has("/assets/halma_bord3d-omgeving_glans-OUD.bin")).toBe(false));
    expect(opslag.has("/assets/halma_bord3d-omgeving_licht-ANDERE.bin")).toBe(true);
    expect(new Uint8Array(await opslag.get("/assets/halma_bord3d-omgeving_glans-NIEUW.bin")!.arrayBuffer())).toEqual(origineel);
  });

  it("valt terug op het gewone .bin-bestand als .bin.xz ontbreekt of mislukt", async () => {
    const origineel = new Uint8Array([7, 8, 9, 10]);
    const haal = vi.fn(async (u: string) =>
      u.endsWith(".xz")
        ? new Response("<html>404</html>", { status: 404, headers: { "content-type": "text/html" } })
        : new Response(origineel, { status: 200, headers: { "content-type": "application/octet-stream" } }),
    );

    const uit = await laadOmgeving("/a.bin", "/a.bin.xz", haal, ontpak);
    expect(uit).toEqual(origineel);
    expect(haal.mock.calls.map((c) => c[0])).toEqual(["/a.bin.xz", "/a.bin"]);
  });
});
