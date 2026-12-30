import { expect, test, vi } from "vitest";
import { leesStartLink, uitnodigingPadUitLink } from "./deeplink";

test("een uitnodigingslink geeft het pad voor het Uitnodiging-scherm", () => {
  expect(uitnodigingPadUitLink("https://leapstone.visser-william.workers.dev/uitnodiging/ABC123")).toBe("/uitnodiging/ABC123");
  expect(uitnodigingPadUitLink("https://leapstone.visser-william.workers.dev/andere/pagina")).toBeNull();
  expect(uitnodigingPadUitLink("geen link")).toBeNull();
});

test("een Uitnodiging van de eigen site (playleapstone.com) en een oude link van workers.dev geven allebei hetzelfde pad", () => {
  expect(uitnodigingPadUitLink("https://playleapstone.com/uitnodiging/ABC123")).toBe("/uitnodiging/ABC123");
  expect(uitnodigingPadUitLink("https://www.playleapstone.com/uitnodiging/ABC123/")).toBe("/uitnodiging/ABC123/");
  // /play/ is het spel zelf, geen Uitnodiging.
  expect(uitnodigingPadUitLink("https://playleapstone.com/play/")).toBeNull();
});

test("het eerste scherm wacht niet op het aanmelden voor latere links, en zo'n link opent daarna toch de Uitnodiging", async () => {
  let krijgLink: ((links: string[]) => void) | undefined;
  vi.doMock("@tauri-apps/plugin-deep-link", () => ({
    getCurrent: async () => ["https://playleapstone.com/uitnodiging/START1"],
    // Het aanmelden wordt nooit bevestigd.
    onOpenUrl: (doe: (links: string[]) => void) => {
      krijgLink = doe;
      return new Promise(() => {});
    },
  }));
  const herlaad = vi.fn();
  // Vervangt ook window.location; document.location blijft de echte van jsdom.
  vi.stubGlobal("location", { reload: herlaad });
  try {
    await leesStartLink();
    expect(document.location.pathname).toBe("/uitnodiging/START1");
    expect(herlaad).not.toHaveBeenCalled();

    krijgLink!(["https://playleapstone.com/andere/pagina"]);
    expect(herlaad).not.toHaveBeenCalled();
    krijgLink!(["https://playleapstone.com/uitnodiging/LATER2"]);
    expect(document.location.pathname).toBe("/uitnodiging/LATER2");
    expect(herlaad).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.doUnmock("@tauri-apps/plugin-deep-link");
    history.replaceState(null, "", "/");
  }
});

test("mislukken het aanmelden en de startlink, dan start de app gewoon", async () => {
  vi.doMock("@tauri-apps/plugin-deep-link", () => ({
    getCurrent: () => Promise.reject(new Error("geen plugin")),
    onOpenUrl: () => Promise.reject(new Error("geen plugin")),
  }));
  try {
    await expect(leesStartLink()).resolves.toBeUndefined();
    expect(window.location.pathname).toBe("/");
  } finally {
    vi.doUnmock("@tauri-apps/plugin-deep-link");
  }
});
