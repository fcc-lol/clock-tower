// Records Clock Tower 1.0 (the time and weather over a looping background video,
// before generated backdrops and code-drawn pieces) frame by frame: the page's
// <video> is paused and seeked to each frame's time before the screenshot.
//
// Serve 1.0 first, from a worktree of the last commit before it was replaced:
//   git worktree add ../clock-tower-1.0 2aa62cc && cd ../clock-tower-1.0
//   cp <background.mp4> public/       (the video it played on the device; not in git)
//   npm ci --ignore-scripts && npm run build && npx vite preview --port 4318
// Then, from this repo:
//   node scripts/render-v1.mjs stills <outDir> 5,60,120         one PNG per time (seconds into the video)
//   node scripts/render-v1.mjs video <out.mp4> <start> <secs>   a 30 fps 1080x1920 clip (+ a PNG of its first frame)
//
// Uses Google Chrome rather than Playwright's Chromium, which cannot play H.264.
import { chromium } from "playwright";
import { spawn } from "node:child_process";

const [mode, out, a, b] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome" }); // Google Chrome: plays H.264
const page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 2, timezoneId: "America/New_York" })).newPage();
await page.goto("http://127.0.0.1:4318/?onDevice=true");
await page.waitForFunction(() => document.querySelector("video")?.readyState >= 2, null, { timeout: 60000 });
await page.waitForTimeout(4000); // weather fetch
await page.evaluate(() => document.querySelector("video").pause());
const seek = (t) => page.evaluate((t) => new Promise((r) => { const v = document.querySelector("video"); v.addEventListener("seeked", () => requestAnimationFrame(() => r()), { once: true }); v.currentTime = t; }), t);

if (mode === "stills") {
  for (const t of a.split(",").map(Number)) { await seek(t); await page.screenshot({ path: `${out}/v1-${String(t).padStart(3, "0")}.png` }); }
} else {
  const FPS = 30, start = Number(a), secs = Number(b);
  await seek(start);
  await page.screenshot({ path: out.replace(/\.mp4$/, ".png") });
  const ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
  for (let f = 0; f < FPS * secs; f++) {
    await seek(start + f / FPS);
    const buf = await page.screenshot({ type: "jpeg", quality: 92, scale: "css" });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on("close", r));
}
await browser.close();
