#!/usr/bin/env node
/**
 * Screenshots of the web app at a phone or desktop size, with headless Chrome over the DevTools
 * protocol. A device-metrics override sets the size, because a headless window cannot be narrower
 * than 500 px.
 *
 *   node tools/shot.mjs --out <dir> [--viewport 390x844] [--dpr 3] [--touch] [--person me]
 *                       [--full] [--click <selector>] [--open <selector>] [--scroll <px>]
 *                       [--wait <ms>] [--check] [--clear] <url> [<url> ...]
 *
 * --full    the whole page, not only the first screen. The window is made as tall as the page
 *           for the picture, so a bar fixed to the bottom is drawn at the page's end.
 * --click   clicks this element before the picture (to open a menu or a sheet)
 * --open    opens every <details> that matches this selector before the picture and the check,
 *           for example "details[class*='tableWrap'], details[class*='more']"
 * --dark    the dark theme
 * --clear   a transparent page background (for icons)
 * --scroll  scrolls the page down by this many pixels before the picture
 * --check   prints layout faults instead of only taking pictures: sideways overflow of the page,
 *           and controls smaller than 44 px
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Reads the command line into options and a list of URLs. */
export function parseArgs(argv) {
  const o = {
    out: null,
    width: 390,
    height: 844,
    dpr: 2,
    touch: false,
    person: null,
    full: false,
    click: null,
    open: null,
    wait: 1200,
    check: false,
    clear: false,
    dark: false,
    scroll: 0,
    urls: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--out") o.out = next();
    else if (a === "--viewport") {
      const m = /^(\d+)x(\d+)$/.exec(next());
      if (!m) throw new Error("--viewport needs a size such as 390x844");
      o.width = Number(m[1]);
      o.height = Number(m[2]);
    } else if (a === "--dpr") o.dpr = Number(next());
    else if (a === "--touch") o.touch = true;
    else if (a === "--person") o.person = next();
    else if (a === "--full") o.full = true;
    else if (a === "--click") o.click = next();
    else if (a === "--open") o.open = next();
    else if (a === "--wait") o.wait = Number(next());
    else if (a === "--check") o.check = true;
    else if (a === "--clear") o.clear = true;
    else if (a === "--dark") o.dark = true;
    else if (a === "--scroll") o.scroll = Number(next());
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else o.urls.push(a);
  }
  if (!o.out) throw new Error("--out <dir> is required");
  if (o.urls.length === 0) throw new Error("give at least one URL");
  return o;
}

/** A file name for one picture: the size, the person and the page. */
export function fileName(o, url) {
  const u = new URL(url);
  const page = (u.pathname.replace(/^\/+|\/+$/g, "").replace(/[^a-z0-9]+/gi, "-") || "today").toLowerCase();
  const extra = u.search ? `-${u.search.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "")}` : "";
  const click = o.click || o.open ? "-open" : "";
  return `${o.width}x${o.height}-${o.person ?? "default"}-${page}${extra}${click}${o.dark ? "-dark" : ""}.png`;
}

/** The tallest picture Chrome draws, in device pixels. */
const MAX_PICTURE_PX = 16_384;

/**
 * Whether a whole page of this height fits one window that Chrome can draw. Then the window is
 * made as tall as the page before the picture, so the page is laid out once at its real width.
 * A capture beyond the window lays the page out again for a moment, and charts that follow
 * their own width are then drawn at their smallest size.
 */
export function fitsOneWindow(heightCss, dpr) {
  return heightCss > 0 && heightCss * dpr <= MAX_PICTURE_PX;
}

/**
 * Runs in the page: the faults a phone layout must not have. The width to hold is the document's
 * own client width: under phone emulation the window's inner width grows with a page that is too
 * wide, so it would hide the very fault it is asked about.
 */
export const CHECK = `(() => {
  const doc = document.documentElement;
  const width = doc.clientWidth;
  const out = { overflow: doc.scrollWidth - width, wide: [], small: [] };
  if (out.overflow > 0)
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.right > width + 1 && r.width > 0 && out.wide.length < 8) {
        let scrolls = false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === "auto" || ox === "scroll" || ox === "hidden") { scrolls = true; break; }
        }
        if (!scrolls) out.wide.push(el.tagName.toLowerCase() + "." + String(el.className).slice(0, 40) + " " + Math.round(r.right));
      }
    }
  for (const el of document.querySelectorAll("a[href], button, select, input, textarea, summary, [role=button], [role=tab]")) {
    // A checkbox or radio is tapped through its label.
    const box = el.matches("input[type=checkbox], input[type=radio]") ? el.closest("label") ?? el : el;
    const r = box.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    if (r.width < 43.5 || r.height < 43.5)
      out.small.push((el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 30) + " " + Math.round(r.width) + "x" + Math.round(r.height));
  }
  return JSON.stringify(out);
})()`;

async function main() {
  const o = parseArgs(process.argv.slice(2));
  // A missing folder would stop the run at the first picture, with the other pages unchecked.
  mkdirSync(o.out, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), "hp-shot-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = "";
      const t = setTimeout(() => reject(new Error("Chrome did not start")), 20_000);
      chrome.stderr.on("data", (d) => {
        buf += d;
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
        if (m) {
          clearTimeout(t);
          resolve(m[1]);
        }
      });
      chrome.on("exit", () => reject(new Error("Chrome stopped early")));
    });
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error("no DevTools connection"));
    });
    let id = 0;
    const pending = new Map();
    const waiters = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      } else if (m.method) {
        for (let i = waiters.length - 1; i >= 0; i--)
          if (waiters[i].method === m.method && waiters[i].sessionId === m.sessionId) {
            waiters[i].resolve(m.params);
            waiters.splice(i, 1);
          }
      }
    };
    const send = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    const event = (method, sessionId) =>
      new Promise((resolve) => waiters.push({ method, sessionId, resolve }));
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    await s("Page.enable");
    await s("Runtime.enable");
    await s("Emulation.setDeviceMetricsOverride", {
      width: o.width,
      height: o.height,
      deviceScaleFactor: o.dpr,
      mobile: o.touch,
    });
    if (o.touch) {
      await s("Emulation.setTouchEmulationEnabled", { enabled: true });
      await s("Emulation.setEmitTouchEventsForMouse", { enabled: true, configuration: "mobile" });
    }
    await s("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: o.dark ? "dark" : "light" }],
    });
    if (o.clear)
      await s("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    if (o.person)
      await s("Page.addScriptToEvaluateOnNewDocument", {
        // The app keeps a picked person together with the login that picked them; a local
        // server names no login, which is the null here.
        source: `try { sessionStorage.setItem("dincharya.person", ${JSON.stringify(JSON.stringify({ id: o.person, by: null }))}); } catch {}`,
      });

    let faults = 0;
    for (const url of o.urls) {
      const loaded = event("Page.loadEventFired", sessionId);
      await s("Page.navigate", { url });
      await loaded;
      await sleep(o.wait);
      if (o.click) {
        const r = await s("Runtime.evaluate", {
          expression: `(() => { const el = document.querySelector(${JSON.stringify(o.click)}); if (!el) return false; el.click(); return true; })()`,
          returnByValue: true,
        });
        if (!r.result.value) console.error(`no element for --click ${o.click} on ${url}`);
        await sleep(400);
      }
      if (o.open) {
        const r = await s("Runtime.evaluate", {
          expression: `(() => { const all = document.querySelectorAll(${JSON.stringify(o.open)}); for (const d of all) d.open = true; return all.length; })()`,
          returnByValue: true,
        });
        if (!r.result.value) console.error(`no element for --open ${o.open} on ${url}`);
        await sleep(400);
      }
      if (o.scroll) {
        await s("Runtime.evaluate", { expression: `window.scrollTo(0, ${o.scroll})` });
        await sleep(400);
      }
      if (o.check) {
        const r = await s("Runtime.evaluate", { expression: CHECK, returnByValue: true });
        const c = JSON.parse(r.result.value);
        const bad = c.overflow > 0 || c.small.length > 0;
        if (bad) faults++;
        console.log(
          `${bad ? "FAULT" : "ok   "} ${url}${c.overflow > 0 ? `\n      page is ${c.overflow}px wider than the screen: ${c.wide.join("; ")}` : ""}${c.small.length ? `\n      small controls: ${c.small.join("; ")}` : ""}`,
        );
      }
      let clip;
      let beyond = false;
      let tall = false;
      if (o.full) {
        const contentHeight = async () => {
          const m = await s("Page.getLayoutMetrics");
          return Math.ceil((m.cssContentSize ?? m.contentSize).height);
        };
        let height = await contentHeight();
        tall = fitsOneWindow(height, o.dpr);
        if (tall) {
          await s("Emulation.setDeviceMetricsOverride", {
            width: o.width,
            height,
            deviceScaleFactor: o.dpr,
            mobile: o.touch,
          });
          await sleep(500);
          height = Math.min(await contentHeight(), Math.floor(MAX_PICTURE_PX / o.dpr));
        } else beyond = true;
        clip = { x: 0, y: 0, width: o.width, height, scale: 1 };
      }
      const shot = await s("Page.captureScreenshot", {
        format: "png",
        ...(clip ? { clip, captureBeyondViewport: beyond } : {}),
      });
      // The next page starts in a window of the asked size again.
      if (tall)
        await s("Emulation.setDeviceMetricsOverride", {
          width: o.width,
          height: o.height,
          deviceScaleFactor: o.dpr,
          mobile: o.touch,
        });
      const file = join(o.out, fileName(o, url));
      writeFileSync(file, Buffer.from(shot.data, "base64"));
      if (!o.check) console.log(file);
    }
    ws.close();
    if (o.check && faults > 0) process.exitCode = 1;
  } finally {
    chrome.kill();
    // A helper that Chrome starts (its updater) can keep this pipe open after Chrome is gone,
    // and the run would then never end.
    chrome.stderr.destroy();
    await new Promise((r) => setTimeout(r, 300));
    rmSync(profile, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().then(
    // End the run by name: nothing that is still open may keep it alive.
    () => process.exit(process.exitCode ?? 0),
    (e) => {
      console.error(e.message);
      process.exit(1);
    },
  );
