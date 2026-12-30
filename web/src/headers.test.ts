import { expect, test } from "vitest";
import landing from "../landing/index.html?raw";
import headers from "../public/_headers?raw";

test("de CSP van de Landingspagina bevat de hash van haar inline script", async () => {
  const scripts = landing.match(/<script>[\s\S]*?<\/script>/g) ?? [];
  expect(scripts).toHaveLength(1);
  const tekst = (scripts[0] ?? "").slice("<script>".length, -"</script>".length);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tekst));
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
  expect(headers).toContain(`'sha256-${hash}'`);
});

test("alleen bestanden met een versie in de naam zijn immutable, vaste bestanden mogen op de achtergrond verversen", () => {
  const regels = headers.split(/\n(?=\/)/).map((blok) => blok.split("\n"));
  const cache = (pad: string) => regels.flatMap(([patroon, ...koppen]) =>
    (patroon.endsWith("*") ? pad.startsWith(patroon.slice(0, -1)) : pad === patroon)
      ? koppen.filter((k) => k.startsWith("  Cache-Control:")).map((k) => k.split(": ")[1])
      : [],
  );
  for (const pad of ["/fonts/font.woff2", "/badges/app.svg", "/rules/img/setup-2.svg"]) {
    expect(cache(pad)).toEqual(["public, max-age=604800, stale-while-revalidate=2592000"]);
  }
  expect(cache("/assets/app.123.js")).toEqual(["public, max-age=31536000, immutable"]);
  for (const pad of ["/play/", "/rules/chinese-checkers", "/"]) expect(cache(pad)).toEqual([]);
});
