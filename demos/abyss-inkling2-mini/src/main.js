// Composition root. <= 80 lines. Never logic here - wiring only.
import { App } from "./app/app.js";

main();

async function main() {
  const app = new App();
  await app.init();
  window.addEventListener("resize", () => app.handleResize());
}
