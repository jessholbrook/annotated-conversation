// Generates README screenshots by driving the real app with Playwright.
// Requires the dev server running on http://localhost:3000 (with an API key
// set, so Claude's annotations are real). Not part of the app build.
import { chromium } from "playwright";
import { mkdirSync } from "fs";

const OUT = "docs/screenshots";
mkdirSync(OUT, { recursive: true });

const URL = process.env.SHOOT_URL || "http://localhost:3000";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1300, height: 880 },
  deviceScaleFactor: 2,
});

const log = (m) => console.log(`• ${m}`);

await page.goto(URL, { waitUntil: "networkidle" });
const img = page.locator('img[alt="Conversation subject"]');
await img.waitFor({ timeout: 20000 });
await sleep(600);

const box = async () => await img.boundingBox();
const at = async (fx, fy) => {
  const b = await box();
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
};

// 1) Hero / empty state
await page.screenshot({ path: `${OUT}/01-hero.png` });
log("01-hero");

// Draw two labelled pins
await page.getByRole("button", { name: "Pin", exact: true }).click();
await sleep(150);

let p = await at(0.5, 0.83);
await page.mouse.click(p.x, p.y);
await page.getByPlaceholder("Ask about this…").fill("Is this gas or electric?");
await page.keyboard.press("Enter");
await sleep(200);

p = await at(0.83, 0.42);
await page.mouse.click(p.x, p.y);
await page.getByPlaceholder("Ask about this…").fill("Built-in oven or microwave?");
await page.keyboard.press("Enter");
await sleep(300);

// 2) You annotating (draft pins + banner)
await page.screenshot({ path: `${OUT}/02-you-annotate.png` });
log("02-you-annotate");

// Send a message and wait for Claude to point back
await page
  .locator("textarea")
  .fill("Answer my two questions, and circle the bowl of fruit.");
const waitResp = page.waitForResponse(
  (r) => r.url().includes("/api/chat"),
  { timeout: 90000 }
);
await page.getByRole("button", { name: "Send", exact: true }).click();
await waitResp;
// let the assistant layer + filmstrip render
await page.getByText(/Story ·/).waitFor({ timeout: 20000 });
await sleep(1500);

// 3) Claude points back (full app + filmstrip)
await page.screenshot({ path: `${OUT}/03-claude-points-back.png` });
log("03-claude-points-back");

// 4) Collage modal
await page.getByRole("button", { name: /Collage/ }).click();
await sleep(800);
await page.screenshot({ path: `${OUT}/04-collage.png` });
log("04-collage");

await browser.close();
console.log("Done.");
