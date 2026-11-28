// Renders every visualization in three weather + time-of-day combos: a 2160x3840
// PNG and an 8 s 1080x1920 MP4 of each. The video is stepped frame by frame
// (manual mode), so it plays smoothly however slow the machine rendering it is.
//
//   npm run build && npx vite preview --port 4317      (in another terminal)
//   node scripts/render-set.mjs <outDir> [baseUrl] [ids...]
//   WORKER=0/3 node scripts/render-set.mjs ...         split across processes: this one does every 3rd piece
//
// Writes <outDir>/<id>/<wx>-<at>.png and .mp4, and <outDir>/combos.json. The combos
// are picked at random from a fixed seed, so a rerun picks the same ones. Needs
// Playwright (`npm i -D playwright && npx playwright install chromium`) and ffmpeg.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";

const [out, base = "http://127.0.0.1:4317", ...only] = process.argv.slice(2);
const [WK, WN] = (process.env.WORKER || "0/1").split("/").map(Number); // this worker renders every WN-th style
const FPS = 30, SECS = 8;
const WX = ["clear", "partly", "overcast", "fog", "drizzle", "rain", "downpour", "storm", "snow", "blizzard", "windy", "heat", "cold"];
const AT = ["dawn", "sunrise", "morning", "noon", "afternoon", "golden", "sunset", "dusk", "night", "midnight"];
const ids = only.length ? only : readdirSync("src/visuals").filter((f) => f.endsWith(".js") && f !== "_example.js").map((f) => f.slice(0, -3)).sort();

// Seeded, so a rerun picks the same combos.
let s = 20261128;
const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (arr, used) => { let v; do v = arr[Math.floor(rand() * arr.length)]; while (used.has(v)); used.add(v); return v; };
const plan = ids.map((id) => { const uw = new Set(), ua = new Set(); return { id, combos: [0, 1, 2].map(() => ({ wx: pick(WX, uw), at: pick(AT, ua) })) }; });
if (WK === 0) writeFileSync(`${out}/combos.json`, JSON.stringify(plan, null, 2));

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 2, timezoneId: "America/New_York" });
for (const { id, combos } of plan.filter((_, i) => i % WN === WK)) {
  const dir = `${out}/${id.replace(/^_/, "")}`;
  mkdirSync(dir, { recursive: true });
  for (const { wx, at } of combos) for (let attempt = 1; attempt <= 3; attempt++) try {
    const name = `${wx}-${at}`;
    const t0 = Date.now();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${base}/visual.html?id=${id}&wx=${wx}&at=${at}&manual=1&warm=12`);
    await page.waitForFunction(() => window.__viz?.ready || window.__viz?.error, null, { timeout: 60000 });
    await page.evaluate(() => window.__viz.advance(0.5));
    await page.screenshot({ path: `${dir}/${name}.png`, timeout: 90000 });
    const ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", `${dir}/${name}.mp4`], { stdio: ["pipe", "inherit", "inherit"] });
    for (let f = 0; f < FPS * SECS; f++) {
      await page.evaluate((dt) => window.__viz.advance(dt, dt), 1 / FPS);
      const buf = await page.screenshot({ type: "jpeg", quality: 92, scale: "css", timeout: 90000 });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    }
    ff.stdin.end();
    await new Promise((r) => ff.on("close", r));
    await page.close();
    console.log(`${id.padEnd(16)} ${name.padEnd(20)} ${((Date.now() - t0) / 1000).toFixed(0)}s${errors.length ? "  ERRORS: " + errors.slice(0, 2).join(" | ") : ""}`);
    break;
  } catch (e) {
    console.log(`${id} ${wx}-${at} attempt ${attempt} failed: ${String(e.message).split("\n")[0]}`);
    for (const p of context.pages()) await p.close().catch(() => {});
  }
}
await browser.close();
