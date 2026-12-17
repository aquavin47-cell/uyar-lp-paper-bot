#!/usr/bin/env node
// Mini app dashboard pantau bot paper Uyar121 (Uniswap v4 Robinhood Chain).
// Read-only: hanya membaca state.json + config.json di folder yang sama.
// Tanpa dependensi. Port 8792 (8788 = NIXON, 8791 = bekas youngpool).
// Jalankan: node miniapp.mjs   (PM2: pm2 start miniapp.mjs --name uyar-miniapp)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.join(DIR, "state.json");
const CONFIG_PATH = path.join(DIR, "config.json");
const PORT = Number(process.env.MINIAPP_PORT || 8792);

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (v, d = 2) => v == null || !Number.isFinite(Number(v)) ? "—"
  : "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v, d = 2) => v == null || !Number.isFinite(Number(v)) ? "—"
  : (Number(v) * 100).toFixed(d) + "%";
const num = (v) => v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("en-US");
function ago(ts, now) {
  if (!ts) return "—";
  const m = Math.max(0, Math.round((now - ts) / 60000));
  if (m < 1) return "baru saja";
  if (m < 60) return m + " menit lalu";
  const h = Math.floor(m / 60);
  if (h < 48) return h + " jam " + (m % 60) + " menit lalu";
  return Math.floor(h / 24) + " hari lalu";
}
function dur(ts, now) {
  if (!ts) return "—";
  const m = Math.max(0, Math.round((now - ts) / 60000));
  return m < 60 ? m + " menit" : Math.floor(m / 60) + " jam " + (m % 60) + " menit";
}
const price = (v) => v == null || !Number.isFinite(Number(v)) ? "—" : "$" + Number(v).toPrecision(4);

function stats(closes, field, pctField) {
  const n = closes.length;
  let wins = 0, gw = 0, gl = 0, tot = 0, totPct = 0;
  for (const c of closes) {
    const p = Number(c[field]) || 0;
    tot += p; totPct += Number(c[pctField]) || 0;
    if (p > 0) { wins++; gw += p; } else if (p < 0) gl += -p;
  }
  return {
    n, wins, wr: n ? wins / n : 0,
    pf: gl > 0 ? gw / gl : gw > 0 ? Infinity : 0,
    meanPct: n ? totPct / n : 0, totalUsd: tot,
  };
}
const pfTxt = (pf) => pf === Infinity ? "∞" : Number(pf).toFixed(2);

function render() {
  const now = Date.now();
  const cfg = readJson(CONFIG_PATH) || {};
  const verdict = cfg.verdict || {};
  const state = readJson(STATE_PATH);
  const head = `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30">
<title>Pantau Uyar LP Paper</title><style>
body{font-family:system-ui,sans-serif;margin:0;padding:14px;background:#0f1115;color:#e8eaed}
h1{font-size:19px;margin:2px 0 2px} .sub{color:#9aa3ad;font-size:13px;margin-bottom:12px}
.card{background:#1a1e26;border:1px solid #2a2f3a;border-radius:12px;padding:12px 14px;margin-bottom:12px}
.card h2{font-size:15px;margin:0 0 8px;color:#c9d1d9}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.big{font-size:24px;font-weight:700}.lbl{color:#9aa3ad;font-size:12px}
table{width:100%;border-collapse:collapse;font-size:13px}
td,th{padding:5px 4px;border-bottom:1px solid #262b36;text-align:left;vertical-align:top}
th{color:#9aa3ad;font-weight:600}.pos{color:#3fb950}.neg{color:#f85149}.warn{color:#d29922}
.bar{height:10px;background:#262b36;border-radius:6px;overflow:hidden;margin:6px 0}
.bar>div{height:100%;background:#2f81f7}
.mut{color:#9aa3ad;font-size:13px}.empty{color:#9aa3ad;padding:8px 0}
</style></head><body>
<h1>Uyar LP Paper — Uniswap v4 Robinhood Chain</h1>
<div class="sub">Dashboard pantau read-only · refresh otomatis 30 detik · ${esc(new Date(now).toISOString().replace("T", " ").slice(0, 19))} UTC</div>`;

  if (!state || !Array.isArray(state.positions)) {
    return head + `<div class="card"><h2>Menunggu tick pertama</h2>
<div class="empty">File state.json belum ada atau belum terbaca. Bot menulis state pada tick pertamanya (cron tiap 5 menit). Halaman ini akan terisi otomatis setelah tick pertama jalan.</div></div></body></html>`;
  }

  const positions = state.positions || [];
  const closes = [...(state.closes || [])].sort((a, b) => b.ts - a.ts);
  const watch = state.watch || {};
  const equity = (Number(state.cashUsd) || 0) +
    positions.reduce((s, p) => s + (Number(p.lastValueUsd ?? p.depositUsd) || 0), 0);
  const capital = Number(state.capitalUsd ?? cfg.capitalUsd) || 300;
  const eqDelta = equity - capital;
  const main = stats(closes, "pnlUsd", "pnlPct");
  const sens = stats(closes, "pnlSensitivityUsd", "pnlSensitivityPct");
  const scan = state.lastScan || null;
  const totalStop = Number(verdict.totalStopEquityUsd) || 210;
  const verdictCloses = Number(verdict.closes) || 30;
  const verdictDays = Number(verdict.days) || 14;
  const daysElapsed = state.startedAt ? (now - state.startedAt) / 86400000 : 0;
  const closeProgress = Math.min(100, closes.length / verdictCloses * 100);
  const dayProgress = Math.min(100, daysElapsed / verdictDays * 100);

  let html = head;

  html += `<div class="card"><h2>Ekuitas</h2><div class="grid">
<div><div class="big">${usd(equity)}</div><div class="lbl">dari modal paper ${usd(capital, 0)} · <span class="${eqDelta >= 0 ? "pos" : "neg"}">${eqDelta >= 0 ? "+" : ""}${usd(eqDelta)} (${pct(capital ? eqDelta / capital : 0)})</span></div></div>
<div><div class="big">${usd(state.cashUsd)}</div><div class="lbl">kas bebas · posisi terbuka ${positions.length}</div></div>
<div><div class="lbl">Tick terakhir</div><div>#${num(state.ticks)} · ${esc(ago(state.lastTickAt, now))}</div><div class="mut">${state.lastTickAt ? esc(new Date(state.lastTickAt).toISOString().replace("T", " ").slice(0, 19)) + " UTC" : "belum ada tick"}</div></div>
<div><div class="lbl">Mulai</div><div>${esc(state.startedAtIso || "—")}</div><div class="mut">hari ke-${daysElapsed.toFixed(1)} dari ${verdictDays}</div></div>
</div>${state.entriesStopped ? `<div class="warn">Entry dihentikan (total stop/verdict).</div>` : ""}</div>`;

  html += `<div class="card"><h2>Scan terakhir</h2>`;
  if (!scan) html += `<div class="empty">Belum ada scan tercatat.</div>`;
  else {
    const rejects = Object.entries(scan.rejected || {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
    html += `<table>
<tr><td>Waktu</td><td>${esc(scan.iso || "—")} (${esc(ago(scan.ts, now))})</td></tr>
<tr><td>Pool v4 discan</td><td>${num(scan.v4Pools)} · disaring ${num(scan.screened)}</td></tr>
<tr><td>Lolos screening</td><td>${num(scan.passedScreening)} · cek TA ${num(scan.taChecked)} · dibuka ${num(scan.opened)}</td></tr>
<tr><td>Status GMGN</td><td>${esc(scan.gmgn || "—")}</td></tr>
${scan.discoveryError ? `<tr><td>Error discovery</td><td class="warn">${esc(scan.discoveryError)}</td></tr>` : ""}
</table>`;
    if (rejects.length) {
      html += `<div class="lbl" style="margin-top:8px">Reject teratas</div><table>` +
        rejects.map(([r, c]) => `<tr><td>${esc(r)}</td><td>${num(c)}x</td></tr>`).join("") + `</table>`;
    }
  }
  html += `</div>`;

  html += `<div class="card"><h2>Posisi terbuka (${positions.length})</h2>`;
  if (!positions.length) html += `<div class="empty">Tidak ada posisi terbuka.</div>`;
  else {
    html += `<table><tr><th>Token</th><th>Umur</th><th>Nilai / PnL</th><th>Range</th></tr>` +
      positions.map((p) => {
        const pnl = (Number(p.lastValueUsd ?? p.depositUsd) || 0) - (Number(p.depositUsd) || 0);
        return `<tr><td>${esc(p.name)}<div class="mut">fee tier asumsi ${esc(p.feeTierPct)}% · fee terkumpul ${usd(p.feesAccruedUsd, 4)}</div></td>
<td>${esc(dur(p.entryTs, now))}<div class="mut">${esc(p.entryIso || "")}</div></td>
<td>${usd(p.lastValueUsd)}<div class="${pnl >= 0 ? "pos" : "neg"}">${pnl >= 0 ? "+" : ""}${usd(pnl)} (${pct(p.depositUsd ? pnl / p.depositUsd : 0)})</div></td>
<td>${price(p.minPriceUsd)} – ${price(p.maxPriceUsd)}<div class="mut">harga ${price(p.lastPriceUsd)}</div></td></tr>`;
      }).join("") + `</table>`;
  }
  html += `</div>`;

  const watchRows = Object.entries(watch);
  html += `<div class="card"><h2>Watch breakout (${watchRows.length})</h2>`;
  if (!watchRows.length) html += `<div class="empty">Tidak ada token menunggu re-enter Bollinger Band.</div>`;
  else html += `<table><tr><th>Token</th><th>Breakout sejak</th></tr>` +
    watchRows.map(([mint, w]) => `<tr><td>${esc(w.name || mint)}</td><td>${esc(ago(w.sinceTs, now))}</td></tr>`).join("") +
    `</table>`;
  html += `</div>`;

  html += `<div class="card"><h2>Riwayat close (${closes.length})</h2>
<table><tr><th>Model</th><th>WR</th><th>PF</th><th>Mean/trade</th><th>Total</th></tr>
<tr><td>Utama</td><td>${pct(main.wr, 1)} (${main.wins}/${main.n})</td><td>${pfTxt(main.pf)}</td><td>${pct(main.meanPct)}</td><td class="${main.totalUsd >= 0 ? "pos" : "neg"}">${usd(main.totalUsd)}</td></tr>
<tr><td>Fee setengah</td><td>${pct(sens.wr, 1)} (${sens.wins}/${sens.n})</td><td>${pfTxt(sens.pf)}</td><td>${pct(sens.meanPct)}</td><td class="${sens.totalUsd >= 0 ? "pos" : "neg"}">${usd(sens.totalUsd)}</td></tr></table>`;
  if (closes.length) {
    html += `<table style="margin-top:8px"><tr><th>Token</th><th>Alasan</th><th>Hold</th><th>PnL</th></tr>` +
      closes.slice(0, 15).map((c) => `<tr><td>${esc(c.name)}<div class="mut">${esc(c.iso || "")}</div></td>
<td>${esc(c.reason)}</td><td>${num(c.holdMin)} mnt</td>
<td class="${Number(c.pnlUsd) >= 0 ? "pos" : "neg"}">${usd(c.pnlUsd)} (${pct(c.pnlPct)})<div class="mut">fee ${usd(c.feesUsd, 4)}</div></td></tr>`).join("") +
      `</table>`;
  } else html += `<div class="empty">Belum ada close.</div>`;
  html += `</div>`;

  html += `<div class="card"><h2>Progres verdict</h2>
<div class="lbl">Close ${closes.length}/${verdictCloses}</div><div class="bar"><div style="width:${closeProgress.toFixed(1)}%"></div></div>
<div class="lbl">Waktu ${daysElapsed.toFixed(1)}/${verdictDays} hari</div><div class="bar"><div style="width:${dayProgress.toFixed(1)}%"></div></div>
<table>
<tr><td>Bar lolos</td><td>WR &gt; ${pct(verdict.winRateBar ?? 0.4, 0)} + PF &gt; ${esc(verdict.profitFactorBar ?? 1.2)}, sensitivitas fee-setengah mean ≥ ${pct(verdict.sensitivityMeanFloorPct ?? -0.01, 0)}/trade</td></tr>
<tr><td>Total stop</td><td>ekuitas &lt; ${usd(totalStop, 0)} — sekarang ${usd(equity)} ${equity < totalStop ? `<span class="neg">KENA</span>` : `<span class="pos">aman</span>`}</td></tr>
${state.verdict ? `<tr><td>Verdict</td><td>${esc(state.verdict.status || JSON.stringify(state.verdict))}${state.verdict.note ? " — " + esc(state.verdict.note) : ""}</td></tr>` : ""}
</table></div>`;

  return html + `</body></html>`;
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET" || (req.url !== "/" && req.url !== "/index.html")) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("tidak ditemukan\n");
  }
  try {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(render());
  } catch (e) {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end("error render: " + e.message + "\n");
  }
});
server.listen(PORT, () => console.log("uyar-miniapp pantau di http://localhost:" + PORT + " (read-only)"));
