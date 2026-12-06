import { dirname, join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function loadUpdatedAgo() {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const source = renderer.match(/function updatedAgo[\s\S]*?\n}/)?.[0];
  assert.ok(source, "updatedAgo function should exist");
  const javascript = source.replaceAll(": number", "").replace(": string", "");
  return runInNewContext(`(${javascript})`);
}

function loadColorClass() {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const source = renderer.match(/function colorClass[\s\S]*?\n}/)?.[0];
  assert.ok(source, "colorClass function should exist");
  const javascript = source
    .replace(/\(pct: number\)/, "(pct)")
    .replace(/:\s*"green"\s*\|\s*"amber"\s*\|\s*"red"/, "");
  return runInNewContext(`(${javascript})`);
}

function loadGuideHtml() {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const source = renderer.match(/function guideHtml[\s\S]*?\n}/)?.[0];
  assert.ok(source, "guideHtml function should exist");
  const javascript = source
    .replaceAll(": number | null", "")
    .replaceAll(": number", "")
    .replaceAll(": boolean", "")
    .replaceAll(": string", "");
  return runInNewContext(`(${javascript})`);
}

function loadRowHtml() {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const escapeSource = renderer.match(/function escapeHtml[\s\S]*?\n}/)?.[0];
  const rowSource = renderer.match(/function rowHtml[\s\S]*?\n}/)?.[0];
  assert.ok(escapeSource, "escapeHtml function should exist");
  assert.ok(rowSource, "rowHtml function should exist");
  const stripTypes = (src) => src
    .replaceAll(": QuotaWindow | null", "")
    .replaceAll(": ResetMode", "")
    .replaceAll(": number | null", "")
    .replaceAll(": number", "")
    .replaceAll(": boolean", "")
    .replaceAll(": string", "");
  return runInNewContext(`(() => {
    ${stripTypes(escapeSource)}
    ${stripTypes(rowSource)}
    return rowHtml;
  })()`, {
    colorClass: loadColorClass(),
    guideHtml: loadGuideHtml(),
    resetText: () => "reset in 1h",
  });
}

test("popover quota bar turns amber at 75 percent", () => {
  const colorClass = loadColorClass();

  assert.equal(colorClass(74), "green");
  assert.equal(colorClass(75), "amber");
  assert.equal(colorClass(90), "amber");
  assert.equal(colorClass(91), "red");
});

test("updated age uses seconds only after ten seconds and before one minute", () => {
  const updatedAgo = loadUpdatedAgo();

  assert.equal(updatedAgo(100, 95), "updated just now");
  assert.equal(updatedAgo(100, 110), "updated just now");
  assert.equal(updatedAgo(100, 111), "updated 11 sec ago");
  assert.equal(updatedAgo(100, 159), "updated 59 sec ago");
  assert.equal(updatedAgo(100, 160), "updated 1 min ago");
});

test("pace marker sits at the fraction of the window that has elapsed", () => {
  const guideHtml = loadGuideHtml();
  const hour = 3600;

  assert.equal(guideHtml(5 * hour, 100 + hour, 100, true), '<div class="guide" style="left:80%"></div>');
  assert.equal(guideHtml(5 * hour, 100 + 5 * hour, 100, true), '<div class="guide" style="left:0%"></div>');
  // A reset already passed overruns the window; the marker clamps at the far edge.
  assert.equal(guideHtml(5 * hour, 100 - hour, 100, true), '<div class="guide" style="left:100%"></div>');
});

test("pace marker is hidden when disabled or when the reset is more than a period out", () => {
  const guideHtml = loadGuideHtml();
  const hour = 3600;

  assert.equal(guideHtml(5 * hour, 100 + hour, 100, false), "");
  assert.equal(guideHtml(5 * hour, null, 100, true), "");
  // OpenCode Go's monthly window resets a full period out (plus calendar/skew
  // overshoot) at the start of each billing period; the elapsed fraction is
  // undefined, so the marker must not be pinned to the left edge.
  assert.equal(guideHtml(30 * 24 * hour, 100 + 30 * 24 * hour + 2 * hour, 100, true), "");
});

test("popover row omits progress fill when usedPct rounds to 0%", () => {
  const rowHtml = loadRowHtml();

  for (const usedPct of [0, 0.15, 0.4, 0.49]) {
    const html = rowHtml("7D", { usedPct, resetsAt: 200 }, 7 * 24 * 3600, 100, "countdown", false);
    assert.match(html, /<span class="pct">0%<\/span>/);
    assert.doesNotMatch(html, /<div class="fill/);
  }

  const onePctHtml = rowHtml("7D", { usedPct: 0.5, resetsAt: 200 }, 7 * 24 * 3600, 100, "countdown", false);
  assert.match(onePctHtml, /<span class="pct">1%<\/span>/);
  assert.match(onePctHtml, /<div class="fill green" style="width:0\.5%"><\/div>/);

  const quarterHtml = rowHtml("7D", { usedPct: 25, resetsAt: 200 }, 7 * 24 * 3600, 100, "countdown", false);
  assert.match(quarterHtml, /<span class="pct">25%<\/span>/);
  assert.match(quarterHtml, /<div class="fill green" style="width:25%"><\/div>/);
});

test("tray progress bar gates DOM and canvas fill on rounded percentage", () => {
  const html = readFileSync(join(root, "src/ui/tray/trayCapture.html"), "utf8");
  const clsSource = html.match(/function cls\(p\)[\s\S]*?\n      \}/)?.[0];
  const segSource = html.match(/function seg\(fillId, pctId, v\)[\s\S]*?\n      \}/)?.[0];
  assert.ok(clsSource, "cls function should exist");
  assert.ok(segSource, "seg function should exist");

  const elements = {
    fw: { style: { width: "" }, className: "" },
    pw: { textContent: "", className: "" },
  };
  const seg = runInNewContext(`(() => {
    ${clsSource}
    ${segSource}
    return seg;
  })()`, {
    document: { getElementById: (id) => elements[id] },
  });

  seg("fw", "pw", 0.4);
  assert.equal(elements.pw.textContent, "0%");
  assert.equal(elements.fw.style.width, "0%");

  seg("fw", "pw", 0.5);
  assert.equal(elements.pw.textContent, "1%");
  assert.equal(elements.fw.style.width, "0.5%");

  assert.match(html, /var pct = Math\.round\(value\);/);
  assert.match(html, /var fillWidth = pct > 0 \? Math\.max\(group\.track \* value \/ 100, 6\) : 0;/);
});

test("popover wires only named assisted-update actions", () => {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const preload = readFileSync(join(root, "src/ui/popover/preload.ts"), "utf8");

  for (const method of [
    "checkForUpdates",
    "downloadUpdate",
    "cancelUpdate",
    "installUpdate",
    "revealUpdate",
  ]) {
    assert.match(renderer, new RegExp(`window\\.quotix\\.${method}\\(`));
  }
  assert.match(preload, /ipcRenderer\.send\("update:check"\)/);
  assert.match(preload, /ipcRenderer\.send\("update:download"\)/);
  assert.doesNotMatch(preload, /send:\s*ipcRenderer\.send/);
  assert.doesNotMatch(renderer, /stagingRoot|appPath|browser_download_url/);
  assert.match(renderer, /updateLabel\.textContent = update\.progress/);
});

test("download progress uses a visible fill and numeric percentage", () => {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const html = readFileSync(join(root, "src/ui/popover/popover.html"), "utf8");
  const main = readFileSync(join(root, "src/main.ts"), "utf8");

  assert.match(html, /role="progressbar"/);
  assert.match(html, /class="update-progress-fill" id="update-progress-fill"/);
  assert.match(renderer, /`\$\{update\.label\} \$\{Math\.round\(progress\)\}%`/);
  assert.match(renderer, /updateProgressFill\.style\.width = `\$\{progress\}%`/);
  assert.match(renderer, /updateProgress\.setAttribute\("aria-valuenow"/);
  assert.match(main, /updateCoordinator\.subscribe\(\(\) => renderPopover\(\)\)/);
});

test("update actions never retain focus", () => {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const html = readFileSync(join(root, "src/ui/popover/popover.html"), "utf8");
  const aboutRenderer = readFileSync(join(root, "src/ui/about/aboutRenderer.ts"), "utf8");
  const buttonFocus = readFileSync(join(root, "src/ui/buttonFocus.ts"), "utf8");

  assert.match(html, /id="update-action"[\s\S]*?tabindex="-1"/);
  assert.match(renderer, /updateButton\.tabIndex = -1/);
  assert.match(renderer, /document\.activeElement === updateButton/);
  assert.match(renderer, /keepButtonsUnfocused\(\)/);
  assert.match(aboutRenderer, /keepButtonsUnfocused\(\)/);
  assert.match(buttonFocus, /button\.tabIndex = -1/);
  assert.match(buttonFocus, /"mousedown", \(event\) => event\.preventDefault\(\)/);
  assert.match(buttonFocus, /"mouseup", \(\) => button\.blur\(\)/);
  assert.match(buttonFocus, /"click", \(\) => button\.blur\(\)/);
  assert.match(renderer, /canActivateUpdateAction\(currentUpdateAction, event\.detail\)/);
  assert.match(renderer, /case "download": window\.quotix\.downloadUpdate\(\)/);
});

test("settings window exposes a fixed open-at-login preference action", () => {
  const renderer = readFileSync(join(root, "src/ui/settings/settingsRenderer.ts"), "utf8");
  const preload = readFileSync(join(root, "src/ui/settings/settingsPreload.ts"), "utf8");
  const html = readFileSync(join(root, "src/ui/settings/settings.html"), "utf8");
  const main = readFileSync(join(root, "src/main.ts"), "utf8");

  assert.match(html, /id="login-mode"/);
  assert.match(renderer, /window\.settings\.setOpenAtLogin\(value === "on"\)/);
  assert.match(preload, /ipcRenderer\.send\("preferences:setOpenAtLogin", value\)/);
  assert.match(main, /function render\(\)[\s\S]*?refreshOpenAtLoginPreference\(\)/);
});

test("settings action opens the settings window and uses a narrow preload API", () => {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const preload = readFileSync(join(root, "src/ui/popover/preload.ts"), "utf8");
  const settingsPreload = readFileSync(join(root, "src/ui/settings/settingsPreload.ts"), "utf8");
  const html = readFileSync(join(root, "src/ui/popover/popover.html"), "utf8");
  const main = readFileSync(join(root, "src/main.ts"), "utf8");

  assert.match(html, /id="settings"[\s\S]*?id="about"/);
  assert.match(renderer, /window\.quotix\.openSettings\(\)/);
  assert.match(preload, /ipcRenderer\.send\("settings:open"\)/);
  assert.doesNotMatch(preload, /ipcRenderer\.send\("settings:close"\)/);
  assert.match(settingsPreload, /ipcRenderer\.send\("settings:close"\)/);
  assert.match(main, /ipcMain\.on\("settings:open"/);
  assert.match(main, /ipcMain\.on\("settings:close"/);
});

test("about action sits beside refresh and uses a narrow preload API", () => {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const preload = readFileSync(join(root, "src/ui/popover/preload.ts"), "utf8");
  const aboutPreload = readFileSync(join(root, "src/ui/about/aboutPreload.ts"), "utf8");
  const html = readFileSync(join(root, "src/ui/popover/popover.html"), "utf8");
  const main = readFileSync(join(root, "src/main.ts"), "utf8");

  assert.match(html, /id="about"[\s\S]*?id="refresh"/);
  assert.match(html, /#about svg\s*\{[\s\S]*?width: 18px;[\s\S]*?height: 18px;/);
  assert.match(renderer, /window\.quotix\.openAbout\(\)/);
  assert.match(preload, /ipcRenderer\.send\("about:open"\)/);
  assert.doesNotMatch(preload, /ipcRenderer\.send\("about:close"\)/);
  assert.match(aboutPreload, /ipcRenderer\.send\("about:close"\)/);
  assert.match(main, /event\.sender === popover\.webContents/);
  assert.match(main, /event\.sender === aboutWindow\.webContents/);
});

test("refresh button disables immediately and follows provider request state", () => {
  const renderer = readFileSync(join(root, "src/ui/popover/popoverRenderer.ts"), "utf8");
  const preload = readFileSync(join(root, "src/ui/popover/preload.ts"), "utf8");
  const html = readFileSync(join(root, "src/ui/popover/popover.html"), "utf8");

  assert.match(renderer, /refreshButton\.disabled = refreshPending \|\| isQuotaRefreshInProgress\(last\)/);
  assert.match(renderer, /refreshButton\.disabled = true;\s*window\.quotix\.refresh\(\)/);
  assert.match(renderer, /window\.quotix\.refresh\(\)[\s\S]*?finally\(\(\) => \{[\s\S]*?refreshPending = false;[\s\S]*?draw\(\)/);
  assert.match(preload, /refresh: \(\): Promise<void> => ipcRenderer\.invoke\("quota:refresh"\)/);
  assert.match(html, /\.icon-btn:disabled/);
});

test("about donation card keeps the QR anonymous on screen and transparent", () => {
  const html = readFileSync(join(root, "src/ui/about/about.html"), "utf8");
  const renderer = readFileSync(join(root, "src/ui/about/aboutRenderer.ts"), "utf8");

  assert.match(html, /<h2>Buy me a coffee<\/h2>/);
  assert.match(html, /Scan with mobile banking app and choose any amount\./);
  assert.match(html, /090-xxx-1123/);
  assert.doesNotMatch(html, /0902811123|090-281-1123/);
  assert.match(html, /src="\.\.\/assets\/promptpay\.png"/);
  assert.match(renderer, /dark: "#ffffff"/);
  assert.match(renderer, /light: "#00000000"/);
});

function tooltipRule() {
  const html = readFileSync(join(root, "src/ui/popover/popover.html"), "utf8");
  const match = html.match(/\.info \.tooltip\s*\{([\s\S]*?)\}/);
  assert.ok(match, ".info .tooltip rule should exist");
  return match[1];
}

test("error tooltip is bounded by the popover instead of the info icon", () => {
  const html = readFileSync(join(root, "src/ui/popover/popover.html"), "utf8");
  const updated = html.match(/\.updated\s*\{([\s\S]*?)\}/);
  assert.ok(updated, ".updated rule should exist");

  // Anchored to the full-width row: anchoring to the icon put the box off-screen,
  // because the icon sits at the right edge and the box grew leftwards.
  assert.match(updated[1], /position:\s*relative/);
  const tooltip = tooltipRule();
  assert.match(tooltip, /left:\s*0/);
  assert.match(tooltip, /right:\s*0/);
  assert.doesNotMatch(tooltip, /max-width/);
  assert.doesNotMatch(tooltip, /width:\s*max-content/);
});

test("error tooltip clamps its height so it cannot spill past the window edge", () => {
  const tooltip = tooltipRule();

  assert.match(tooltip, /-webkit-line-clamp:\s*3/);
  assert.match(tooltip, /overflow:\s*hidden/);
});

test("settings window displays sources table with popover checkboxes and menu bar radio selection", () => {
  const html = readFileSync(join(root, "src/ui/settings/settings.html"), "utf8");
  const renderer = readFileSync(join(root, "src/ui/settings/settingsRenderer.ts"), "utf8");

  assert.match(html, /class="sources-table"/);
  assert.match(html, /data-provider="claude"/);
  assert.match(html, /data-provider="codex"/);
  assert.match(html, /data-provider="opencode"/);
  assert.match(html, /data-provider="google"/);
  assert.match(html, /class="source-popover-check"/);
  assert.match(html, /class="source-menubar-radio"/);
  assert.match(renderer, /window\.settings\.setSources\(newSources\)/);
  assert.match(renderer, /window\.settings\.setMenuBarSource\(/);
});
