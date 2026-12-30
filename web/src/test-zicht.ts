/** Tests: zet de app in beeld of op de achtergrond, zoals de telefoon het meldt (`visibilitychange`). */
export function zetInBeeld(zichtbaar: boolean): void {
  Object.defineProperty(document, "visibilityState", { value: zichtbaar ? "visible" : "hidden", configurable: true });
  Object.defineProperty(document, "hidden", { value: !zichtbaar, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}
