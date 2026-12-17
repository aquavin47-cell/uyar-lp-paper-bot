#!/usr/bin/env node
// uyar-lp-paper-bot — bot PAPER play Uyar121 (@uyar121, post 10 Agu 2026)
// di Uniswap v4, Robinhood Chain (chain basah pilihan Mulyo: "kita ganti
// chain cari yang masih basah" — BUKAN adaptasi Meteora DLMM Solana).
// VIRTUAL saja: tanpa wallet, tanpa private key, tanpa transaksi, tanpa live.
//
// Play sumber: screening GMGN TF 5m/15m + DexScreener token pump; volume
// 5m >10k (pasar sepi >5k — Mulyo memilih ambang 5k), volume 1h >=100k
// (sepi >50k), total transaksi buy+sell >100, mcap >100k makin besar makin
// baik; chart uptrend menembus Bollinger Band atas TF 5m/15m, entry
// menunggu candle hijau panjang menembus BB atas lalu harga turun kembali
// masuk BB dengan tren tetap uptrend (EMA50, Supertrend, BB, BB%);
// Fibonacci low terendah ke high terbaru: max price di garis fib
// merah/oranye, min price sampai support; fee tier tinggi untuk chart liar
// (Uniswap v4 5-25%, tenang >=3%); pool diurut volume 24 jam terbesar
// bukan TVL, skip pool tanpa transaksi orang lain; exit secukupnya, bila
// yakin tunggu OOR di atas.
//
// Data nyata (terprobe 17 Des 2026): GeckoTerminal network "robinhood"
// (dex uniswap-v4-robinhood: pool, volume m5/h1/h24, transaksi buy/sell,
// reserve USD, FDV, OHLCV aggregate 5/15 menit) + DexScreener chain
// "robinhood" label v4 untuk konfirmasi. Keterbatasan jujur: holders,
// top10, dev %, bots, dan fee tier v4 tidak tersedia dari API publik ini;
// mcap sering null sehingga FDV dipakai sebagai proxy berlabel; fee tier
// diasumsikan dari volatilitas (config feeModel), sensitivitas fee setengah.
//
// Modal paper $300 (setara kasar 2 SOL / 0,1 ETH), posisi $30, maks 4.
// Akuntansi: nilai posisi concentrated-liquidity eksak (single side quote
// di bawah harga, range fib) + fee terakru dari volume pool nyata x tier
// asumsi x share likuiditas. Sensitivitas: fee setengah.
// Verdict 30 close / 14 hari, total stop ekuitas < $210.
//
// Mode: node bot.mjs tick | status | verdict | self-test
// Cron: */5 * * * * cd /home/ubuntu/uyar-lp-paper-bot && node bot.mjs tick >> bot.log 2>&1
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.join(DIR, "state.json");
const LOCK_PATH = path.join(DIR, "bot.lock");
const CONFIG_PATH = path.join(DIR, "config.json");
const GECKO_BASE = "https://api.geckoterminal.com/api/v2";
const GMGN_BASE = "https://openapi.gmgn.ai";
// GMGN_API_KEY opsional dari .env folder bot / environment. Key tidak
// pernah dicetak ke log. Tanpa key: screening GeckoTerminal saja.
function loadEnv() {
  const out = {};
  try {
    for (const line of fs.readFileSync(path.join(DIR, ".env"), "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch (_) {}
  return { ...out, ...process.env };
}
const GMGN_API_KEY = loadEnv().GMGN_API_KEY || "";
const FEE_ACCRUAL_CAP_MIN = 10;

// ---------------------------------------------------------------- config
function fail(msg) { throw new Error("config.json TIDAK VALID: " + msg); }
const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const isFin = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));
const num = (v) => (isFin(v) ? Number(v) : null);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const r4 = (x) => Math.round((Number(x) || 0) * 10000) / 10000;
const r6 = (x) => Math.round((Number(x) || 0) * 1000000) / 1000000;
const iso = (ms) => new Date(ms).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function validateConfig(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) fail("isi bukan object JSON");
  if (c.version !== 1) fail("version harus 1");
  if (!c.chain || c.chain.geckoNetwork !== "robinhood") fail("chain.geckoNetwork harus robinhood");
  if (!isNum(c.capitalUsd) || c.capitalUsd <= 0) fail("capitalUsd > 0");
  const p = c.position || {};
  if (!isNum(p.sizeUsd) || p.sizeUsd <= 0) fail("position.sizeUsd > 0");
  if (!Number.isInteger(p.maxOpenTotal) || p.maxOpenTotal < 1) fail("maxOpenTotal integer >= 1");
  if (p.maxOpenTotal * p.sizeUsd > c.capitalUsd + 1e-9) fail("maxOpenTotal x sizeUsd melebihi capitalUsd");
  const s = c.screening || {};
  for (const k of ["volume5mMinUsd", "volume1hMinUsd", "txTotalMin", "marketCapMinUsd",
    "marketCapMaxUsd", "liquidityMinUsd", "uniqueTraders1hMin", "buyRatioMinPct"])
    if (!isNum(s[k]) || s[k] < 0) fail("screening." + k + " angka >= 0");
  const x = c.exits || {};
  if (!isNum(x.slPct) || x.slPct <= 0 || x.slPct >= 1) fail("exits.slPct fraksi 0..1");
  if (!isNum(x.timestopMinutes) || x.timestopMinutes <= 0) fail("exits.timestopMinutes > 0");
  const v = c.verdict || {};
  if (!Number.isInteger(v.closes) || v.closes < 1) fail("verdict.closes integer >= 1");
  if (!isNum(v.days) || v.days <= 0) fail("verdict.days > 0");
  if (!isNum(v.totalStopEquityUsd) || v.totalStopEquityUsd <= 0 || v.totalStopEquityUsd >= c.capitalUsd)
    fail("verdict.totalStopEquityUsd 0 < x < capitalUsd");
  return c;
}
function loadConfig() {
  let c;
  try { c = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")); }
  catch (e) { throw new Error("config.json tidak bisa dibaca: " + e.message); }
  return validateConfig(c);
}
const CFG = loadConfig();
const S = CFG.screening, TA = CFG.ta, RG = CFG.range, EX = CFG.exits, FM = CFG.feeModel;
const SIZE_USD = CFG.position.sizeUsd, MAX_OPEN = CFG.position.maxOpenTotal;
const DEDUP_MS = (CFG.position.dedupHours || 6) * 3600000;
const NETWORK = CFG.chain.geckoNetwork, DEX_ID = CFG.chain.dexId;

// ---------------------------------------------------------------- http
async function fetchJson(url, timeoutMs = 15000) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json", "user-agent": "uyar-lp-paper-bot/1.0 (+paper-trade)" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error("HTTP " + res.status + " " + url.split("?")[0]);
      return await res.json();
    } catch (e) { lastErr = e; if (attempt === 0) await sleep(1500); }
  }
  throw lastErr;
}

// ---------------------------------------------------------------- lock
export function acquireLock(lockPath, staleMs = 10 * 60000) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }));
      fs.closeSync(fd);
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let stale = false;
      try { stale = Date.now() - Number(JSON.parse(fs.readFileSync(lockPath, "utf8")).ts || 0) > staleMs; }
      catch (_) { stale = true; }
      if (!stale) return false;
      try { fs.unlinkSync(lockPath); } catch (_) {}
    }
  }
  return false;
}
export function releaseLock(lockPath) { try { fs.unlinkSync(lockPath); } catch (_) {} }

// ---------------------------------------------------------------- TA murni
export function emaSeries(values, period) {
  const out = [], k = 2 / (period + 1);
  let prev = null;
  for (const v of values) { prev = prev === null ? v : v * k + prev * (1 - k); out.push(prev); }
  return out;
}
export function bollinger(values, period = 20, mult = 2) {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const sd = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period);
  const upper = mean + mult * sd, lower = mean - mult * sd;
  const last = values[values.length - 1];
  return { mean, upper, lower, sd, pctB: upper > lower ? (last - lower) / (upper - lower) : 0.5 };
}
export function supertrend(candles, atrPeriod = 10, multiplier = 3) {
  if (candles.length < atrPeriod + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], prev = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close)));
  }
  let atr = trs.slice(0, atrPeriod).reduce((a, b) => a + b, 0) / atrPeriod;
  let upperBand = null, lowerBand = null, direction = 1, st = null;
  for (let i = atrPeriod; i < candles.length; i++) {
    atr = (atr * (atrPeriod - 1) + trs[i - 1]) / atrPeriod;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    let basicUpper = hl2 + multiplier * atr;
    let basicLower = hl2 - multiplier * atr;
    if (upperBand !== null && !(basicUpper < upperBand || candles[i - 1].close > upperBand)) basicUpper = upperBand;
    if (lowerBand !== null && !(basicLower > lowerBand || candles[i - 1].close < lowerBand)) basicLower = lowerBand;
    if (direction === 1) { st = basicLower; if (candles[i].close < st) direction = -1; }
    else { st = basicUpper; if (candles[i].close > st) direction = 1; }
    upperBand = basicUpper; lowerBand = basicLower;
  }
  return { value: st, direction, bullish: direction === 1, atr };
}
export function analyzeTa(candles) {
  if (!Array.isArray(candles) || candles.length < 25) return null;
  const closes = candles.map((c) => c.close);
  const last = candles[candles.length - 1], prev = candles[candles.length - 2];
  const ema = emaSeries(closes, TA.emaPeriod);
  const emaLast = ema[ema.length - 1];
  const bb = bollinger(closes, TA.bbPeriod, TA.bbStdDev);
  const bbPrev = bollinger(closes.slice(0, -1), TA.bbPeriod, TA.bbStdDev);
  const st = supertrend(candles, TA.supertrendAtrPeriod, TA.supertrendMultiplier);
  if (!bb || !st) return null;
  const body = (c) => (c.open > 0 ? ((c.close - c.open) / c.open) * 100 : 0);
  const breakoutPrev = prev.close > (bbPrev ? bbPrev.upper : Infinity) &&
    prev.close > prev.open && body(prev) >= TA.breakoutBodyMinPct;
  const breakoutLast = last.close > bb.upper && last.close > last.open &&
    body(last) >= TA.breakoutBodyMinPct;
  return {
    candles: candles.length, close: last.close, ema50: emaLast,
    bbUpper: bb.upper, bbMean: bb.mean, bbLower: bb.lower, pctB: bb.pctB,
    supertrendBullish: st.bullish, uptrend: last.close > emaLast && st.bullish,
    breakout: breakoutPrev || breakoutLast, breakoutLast,
    reentered: last.close <= bb.upper && last.close > bb.mean,
    swingLow: Math.min(...candles.map((c) => c.low)),
    swingHigh: Math.max(...candles.map((c) => c.high)),
    volatilityPct: last.close > 0 ? (st.atr / last.close) * 100 : null,
  };
}
export function fibRange(ta, priceUsd) {
  const { swingLow, swingHigh } = ta;
  if (!(swingHigh > swingLow) || !(priceUsd > 0)) return null;
  const maxPrice = Math.min(priceUsd, swingLow + RG.fibMaxLevel * (swingHigh - swingLow));
  const minPrice = swingLow + RG.fibMinLevel * (swingHigh - swingLow);
  if (!(maxPrice > minPrice)) return null;
  return { minPrice, maxPrice, swingLow, swingHigh };
}

// ---------------------------------------------------------------- model CL
// Posisi concentrated liquidity single side quote di bawah harga:
// deposit USD D, range [min, max], max <= harga entry.
// L = D / (sqrt(max) - sqrt(min)).
// Nilai harga pada harga p:
//  p >= max : D (semua quote, menunggu turun / OOR atas)
//  p <= min : semua base, nilai = L*(1/sqrt(min)-1/sqrt(max))*p
//  di antara: quote L*(sqrt(p)-sqrt(min)) + base L*(1/sqrt(p)-1/sqrt(max))*p
// Nilai harga tidak pernah melebihi deposit; profit hanya dari fee. Pure.
export function clValueUsd(deposit, minPrice, maxPrice, price) {
  if (!(deposit > 0) || !(maxPrice > minPrice) || minPrice <= 0 || !(price > 0)) return 0;
  const sMin = Math.sqrt(minPrice), sMax = Math.sqrt(maxPrice), sP = Math.sqrt(price);
  const L = deposit / (sMax - sMin);
  if (price >= maxPrice) return deposit;
  if (price <= minPrice) return L * (1 / sMin - 1 / sMax) * price;
  return L * (sP - sMin) + L * (1 / sP - 1 / sMax) * price;
}
export function positionValue(pos, price, feeScale = 1) {
  return clValueUsd(pos.depositUsd, pos.minPriceUsd, pos.maxPriceUsd, price) +
    (pos.feesAccruedUsd || 0) * feeScale;
}
export function inRangeForFee(pos, price) {
  return price >= pos.minPriceUsd && price < pos.maxPriceUsd;
}
// Fee satu tick: volume pool per menit x tier asumsi x share likuiditas
// (deposit / reserve pool), hanya saat harga in-range. Volume per menit
// dari volume 5m terakhir (LOCF). Cap menit anti-downtime.
export function accrueFee(pos, price, volume5mUsd, reserveUsd, nowMs) {
  const last = pos.lastFeeTs ?? pos.entryTs;
  const elapsedMin = clamp((nowMs - last) / 60000, 0, FEE_ACCRUAL_CAP_MIN);
  pos.lastFeeTs = nowMs;
  if (!isFin(price) || !isFin(volume5mUsd) || !isFin(reserveUsd) || reserveUsd <= 0) return 0;
  if (!inRangeForFee(pos, price)) return 0;
  const share = clamp(pos.depositUsd / reserveUsd, 0, 0.5);
  const d = (volume5mUsd / 5) * elapsedMin * (pos.feeTierPct / 100) * share;
  pos.feesAccruedUsd = (pos.feesAccruedUsd || 0) + d;
  return d;
}
export function feeTierFor(volatilityPct) {
  return volatilityPct !== null && volatilityPct >= FM.wildVolatilityPct
    ? FM.wildTierPct : FM.calmTierPct;
}
export function checkExit(pos, price, nowMs) {
  const value = positionValue(pos, price, 1);
  if (isFin(price) && price >= pos.maxPriceUsd * (1 + EX.oorAboveBufferPct / 100) &&
      price >= pos.entryPriceUsd)
    return { reason: "OOR_ATAS", value };
  if (value <= pos.depositUsd * (1 - EX.slPct)) return { reason: "SL", value };
  if (nowMs - pos.entryTs >= EX.timestopMinutes * 60000) return { reason: "TIMESTOP", value };
  return null;
}

// ---------------------------------------------------------------- screening
export function normalizePool(p) {
  if (!p || typeof p !== "object") return null;
  const a = p.attributes || {};
  const rel = p.relationships || {};
  const dexId = rel.dex?.data?.id || null;
  const baseId = rel.base_token?.data?.id || "";
  const quoteId = rel.quote_token?.data?.id || "";
  const mint = baseId.includes("_") ? baseId.split("_").slice(1).join("_") : null;
  const vol = a.volume_usd || {}, tx = a.transactions || {};
  const txOf = (w) => {
    const t = tx[w] || {};
    return { buys: num(t.buys), sells: num(t.sells), uniqueTraders: num(t.unique_traders) };
  };
  const cand = {
    pool: a.address, name: a.name || "", dexId, mint,
    quoteMint: quoteId.includes("_") ? quoteId.split("_").slice(1).join("_") : null,
    priceUsd: num(a.base_token_price_usd),
    volume5mUsd: num(vol.m5), volume1hUsd: num(vol.h1), volume24hUsd: num(vol.h24),
    tx5m: txOf("m5"), tx1h: txOf("h1"), tx24h: txOf("h24"),
    liquidityUsd: num(a.reserve_in_usd),
    marketCapUsd: num(a.market_cap_usd), fdvUsd: num(a.fdv_usd),
    poolCreatedAtMs: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
    priceChange5mPct: num(a.price_change_percentage?.m5),
    priceChange1hPct: num(a.price_change_percentage?.h1),
  };
  cand.mcapProxyUsd = cand.marketCapUsd ?? cand.fdvUsd;
  cand.mcapIsFdvProxy = cand.marketCapUsd === null && cand.fdvUsd !== null;
  if (!cand.pool || typeof cand.pool !== "string") return null;
  if (cand.priceUsd === null || cand.priceUsd <= 0) return null;
  return cand;
}
// Gate screening play Uyar (fail-closed). Hanya pool Uniswap v4 Robinhood.
export function screeningReject(c) {
  const reasons = [];
  if (!c) return ["pool-tidak-valid"];
  if (c.dexId !== DEX_ID) reasons.push("bukan-uniswap-v4");
  if (c.volume5mUsd === null || c.volume5mUsd < S.volume5mMinUsd) reasons.push("vol5m<5k");
  if (c.volume1hUsd === null || c.volume1hUsd < S.volume1hMinUsd) reasons.push("vol1h<50k");
  const txTotal = (c.tx1h.buys ?? 0) + (c.tx1h.sells ?? 0);
  if (txTotal < S.txTotalMin) reasons.push("tx-buy-sell<100");
  if (c.mcapProxyUsd === null || c.mcapProxyUsd < S.marketCapMinUsd) reasons.push("mcap<100k");
  if (c.mcapProxyUsd !== null && c.mcapProxyUsd > S.marketCapMaxUsd) reasons.push("mcap>max");
  if (c.liquidityUsd === null || c.liquidityUsd < S.liquidityMinUsd) reasons.push("likuiditas<min");
  // Skip pool tanpa transaksi orang lain + anti-wash: trader unik cukup,
  // dan volume besar dengan tx sedikit = wash (terlihat di pool v4 teratas).
  if (c.tx1h.uniqueTraders === null || c.tx1h.uniqueTraders < S.uniqueTraders1hMin)
    reasons.push("trader-unik<30");
  const buyRatio = txTotal > 0 ? ((c.tx1h.buys ?? 0) / txTotal) * 100 : null;
  if (buyRatio === null || buyRatio <= S.buyRatioMinPct) reasons.push("buy-ratio<=50");
  c.txTotal1h = txTotal; c.buyRatioPct = buyRatio;
  return reasons;
}
// Satu pool per mint: volume 24 jam terbesar (bukan TVL). Pure.
export function pickBestPoolPerMint(cands) {
  const byMint = new Map();
  for (const c of cands) {
    const cur = byMint.get(c.mint);
    if (!cur || (c.volume24hUsd ?? 0) > (cur.volume24hUsd ?? 0)) byMint.set(c.mint, c);
  }
  return [...byMint.values()];
}

// ---------------------------------------------------------------- state
function freshState(nowMs) {
  return {
    version: 1, startedAt: nowMs, startedAtIso: iso(nowMs),
    capitalUsd: CFG.capitalUsd, cashUsd: CFG.capitalUsd,
    positions: [], closes: [], watch: {}, lastEntryByPool: {},
    ticks: 0, lastTickAt: null, lastScan: null,
    verdict: null, verdictWrittenAt: null, entriesStopped: false,
    gmgnCooldownUntil: null,
  };
}
function loadState(nowMs) {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    if (!s || s.version !== 1 || !Array.isArray(s.positions) || !Array.isArray(s.closes))
      throw new Error("bad state");
    s.watch = s.watch || {}; s.lastEntryByPool = s.lastEntryByPool || {};
    return s;
  } catch (e) {
    if (e.code !== "ENOENT") console.error("state load failed, starting fresh:", e.message);
    const s = freshState(nowMs); saveState(s); return s;
  }
}
function saveState(state) {
  const tmp = STATE_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, STATE_PATH);
}
export function equity(state) {
  let eq = Number(state.cashUsd) || 0;
  for (const p of state.positions) eq += Number(p.lastValueUsd ?? p.depositUsd) || 0;
  return eq;
}

// ---------------------------------------------------------------- verdict
export function verdictStats(closes, field = "pnlUsd") {
  const n = closes.length;
  let wins = 0, grossWin = 0, grossLoss = 0, totalPnl = 0, totalPct = 0;
  for (const c of closes) {
    const pnl = Number(c[field]) || 0;
    totalPnl += pnl;
    totalPct += Number(c[field === "pnlUsd" ? "pnlPct" : "pnlSensitivityPct"]) || 0;
    if (pnl > 0) { wins++; grossWin += pnl; }
    else if (pnl < 0) grossLoss += -pnl;
  }
  const wr = n > 0 ? wins / n : 0;
  const pf = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
  return {
    field, n, wins, wr: r4(wr),
    pf: Number.isFinite(pf) ? r4(pf) : "Infinity",
    meanPct: r4(n > 0 ? totalPct / n : 0), totalPnlUsd: r4(totalPnl),
    pass: n > 0 && wr > CFG.verdict.winRateBar && pf > CFG.verdict.profitFactorBar,
  };
}
// Lolos: WR >40% + PF >1,2 model utama DAN sensitivitas fee-setengah
// mean >= -1%/trade (bar kejujuran asumsi fee tier).
export function verdictTwoModel(closes) {
  const main = verdictStats(closes, "pnlUsd");
  const sens = verdictStats(closes, "pnlSensitivityUsd");
  let status;
  if (closes.length === 0) status = "no-closes";
  else if (main.pass && sens.meanPct >= CFG.verdict.sensitivityMeanFloorPct) status = "pass";
  else if (main.pass) status = "depends-on-fee-assumption";
  else status = "fail";
  return { main, sens, status, pass: status === "pass" };
}
function maybeTriggerVerdict(state, nowMs) {
  if (state.verdictWrittenAt) return null;
  const stopped = equity(state) < CFG.verdict.totalStopEquityUsd;
  const triggered = state.closes.length >= CFG.verdict.closes ||
    nowMs - state.startedAt >= CFG.verdict.days * 86400000;
  if (!stopped && !triggered) return null;
  const two = verdictTwoModel(state.closes);
  const note = stopped ? "TOTAL STOP kena (ekuitas < $" + CFG.verdict.totalStopEquityUsd + ")."
    : state.closes.length >= CFG.verdict.closes ? CFG.verdict.closes + " close tercapai."
    : CFG.verdict.days + " hari tercapai.";
  const date = new Date(nowMs).toISOString().slice(0, 10);
  const file = path.join(DIR, "verdict-uyar-" + date + ".md");
  const rows = [...state.closes].sort((a, b) => a.ts - b.ts).map((c) =>
    "| " + c.iso + " | " + c.name + " | " + c.reason + " | " + c.holdMin + "m | " +
    (c.pnlPct * 100).toFixed(2) + "% | " + (c.pnlSensitivityPct * 100).toFixed(2) +
    "% | $" + c.feesUsd.toFixed(4) + " |").join("\n");
  fs.writeFileSync(file,
    "# Verdict paper Uyar LP Uniswap v4 Robinhood Chain — " + date + "\n\n- Catatan: " + note +
    "\n- Start: " + state.startedAtIso + " | Close: " + state.closes.length +
    " | Terbuka: " + state.positions.length + " | Ekuitas: $" + equity(state).toFixed(2) +
    "\n- **Status: " + two.status + "** (bar: WR >" + CFG.verdict.winRateBar * 100 +
    "% + PF >" + CFG.verdict.profitFactorBar + "; sensitivitas fee-setengah mean >= " +
    CFG.verdict.sensitivityMeanFloorPct * 100 + "%/trade)\n\n" +
    "| Model | n | WR | PF | Mean/trade | Total |\n|---|---|---|---|---|---|\n" +
    "| Utama | " + two.main.n + " | " + (two.main.wr * 100).toFixed(1) + "% | " + two.main.pf +
    " | " + (two.main.meanPct * 100).toFixed(2) + "% | $" + two.main.totalPnlUsd + " |\n" +
    "| Fee setengah | " + two.sens.n + " | " + (two.sens.wr * 100).toFixed(1) + "% | " + two.sens.pf +
    " | " + (two.sens.meanPct * 100).toFixed(2) + "% | $" + two.sens.totalPnlUsd + " |\n\n" +
    "| Waktu UTC | Pool | Exit | Hold | PnL | PnL sens | Fee |\n|---|---|---|---|---|---|---|\n" +
    rows + "\n", "utf8");
  state.verdict = { ...two, note, at: nowMs, file: path.basename(file) };
  state.verdictWrittenAt = nowMs;
  state.entriesStopped = true;
  return two;
}

// ---------------------------------------------------------------- open/close
export function openPosition(state, cand, ta5, ta15, range, feeTierPct, nowMs) {
  if (state.positions.length >= MAX_OPEN) return null;
  if (state.cashUsd < SIZE_USD - 1e-9) return null;
  const pos = {
    id: cand.pool + ":" + nowMs, pool: cand.pool, name: cand.name, mint: cand.mint,
    depositUsd: SIZE_USD, feeTierPct,
    entryTs: nowMs, entryIso: iso(nowMs), entryPriceUsd: cand.priceUsd,
    minPriceUsd: range.minPrice, maxPriceUsd: range.maxPrice,
    swingLowUsd: range.swingLow, swingHighUsd: range.swingHigh,
    feesAccruedUsd: 0, lastFeeTs: nowMs,
    lastVolume5mUsd: cand.volume5mUsd, lastReserveUsd: cand.liquidityUsd,
    lastPriceUsd: cand.priceUsd, lastValueUsd: SIZE_USD, lastValueSensitivityUsd: SIZE_USD,
    thesis: {
      why: "Uptrend BB breakout lalu re-enter BB (5m pctB " + ta5.pctB.toFixed(2) +
        (ta15 ? ", 15m pctB " + ta15.pctB.toFixed(2) : "") + "), vol5m $" +
        Math.round(cand.volume5mUsd) + ", vol1h $" + Math.round(cand.volume1hUsd) +
        ", tx1h " + cand.txTotal1h + ", mcap" + (cand.mcapIsFdvProxy ? " (FDV proxy)" : "") +
        " $" + Math.round(cand.mcapProxyUsd) + ", fee tier asumsi " + feeTierPct +
        "%, range fib $" + range.minPrice.toPrecision(4) + "-$" + range.maxPrice.toPrecision(4) + ".",
      invalidation: "SL -" + EX.slPct * 100 + "% nilai posisi.",
      target: "OOR di atas max fib, atau timestop " + EX.timestopMinutes + " menit.",
      entryVolume5mUsd: cand.volume5mUsd, entryVolume1hUsd: cand.volume1hUsd,
      entryBuyRatioPct: cand.buyRatioPct, entryFeeTierPct: feeTierPct,
    },
  };
  state.cashUsd = r4(state.cashUsd - SIZE_USD);
  state.positions.push(pos);
  state.lastEntryByPool[cand.pool] = nowMs;
  return pos;
}
export function recordClose(state, pos, price, reason, nowMs) {
  const value = positionValue(pos, price, 1);
  const valueSens = positionValue(pos, price, 0.5);
  const pnlUsd = r4(value - pos.depositUsd);
  const pnlSensitivityUsd = r4(valueSens - pos.depositUsd);
  const close = {
    ts: nowMs, iso: iso(nowMs), pool: pos.pool, name: pos.name, mint: pos.mint,
    entryTs: pos.entryTs, exitTs: nowMs,
    holdMin: Math.round((nowMs - pos.entryTs) / 60000),
    entryPriceUsd: pos.entryPriceUsd, exitPriceUsd: price,
    sizeUsd: pos.depositUsd, feeTierPct: pos.feeTierPct,
    feesUsd: r4(pos.feesAccruedUsd || 0),
    valueAtCloseUsd: r4(value), valueSensitivityUsd: r4(valueSens),
    pnlUsd, pnlSensitivityUsd,
    pnlPriceUsd: r4(clValueUsd(pos.depositUsd, pos.minPriceUsd, pos.maxPriceUsd, price) - pos.depositUsd),
    pnlPct: r4(pnlUsd / pos.depositUsd),
    pnlSensitivityPct: r4(pnlSensitivityUsd / pos.depositUsd),
    reason, thesis: pos.thesis,
  };
  state.closes.push(close);
  state.cashUsd = r4(state.cashUsd + value);
  state.positions = state.positions.filter((p) => p.id !== pos.id);
  return close;
}

// ---------------------------------------------------------------- fetchers
async function fetchV4Pools(pages = 3) {
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const url = GECKO_BASE + "/networks/" + NETWORK + "/dexes/" + DEX_ID +
      "/pools?page=" + page + "&sort=h24_volume_usd_desc";
    const data = await fetchJson(url);
    const list = Array.isArray(data.data) ? data.data : [];
    out.push(...list);
    if (list.length === 0) break;
    await sleep(2200);
  }
  return out;
}
// Discovery gabungan: top volume 24j saja didominasi pool wash lama,
// sedangkan play sumber mulai dari trending/hot 5m-15m. Trending dan
// new pools jaringan digabung (screening tetap menolak bukan-v4),
// dedup per alamat pool. Kegagalan satu sumber tidak mematikan tick.
export function mergeDiscovery(lists) {
  const byAddr = new Map();
  const counts = {};
  for (const [source, list] of Object.entries(lists || {})) {
    counts[source] = Array.isArray(list) ? list.length : 0;
    for (const raw of list || []) {
      const addr = raw?.attributes?.address;
      if (addr && !byAddr.has(addr)) byAddr.set(addr, raw);
    }
  }
  return { pools: [...byAddr.values()], counts };
}
async function fetchDiscoveryPools() {
  const lists = {};
  const errors = [];
  try { lists.top24h = await fetchV4Pools(5); }
  catch (e) { errors.push("top24h:" + e.message); }
  for (const [source, path] of [["trending", "trending_pools"], ["baru", "new_pools"]]) {
    try {
      await sleep(2200);
      const data = await fetchJson(GECKO_BASE + "/networks/" + NETWORK + "/" + path + "?page=1");
      lists[source] = Array.isArray(data.data) ? data.data : [];
    } catch (e) { errors.push(source + ":" + e.message); }
  }
  const { pools, counts } = mergeDiscovery(lists);
  if (pools.length === 0 && errors.length) throw new Error(errors.join("; "));
  return { pools, counts, errors };
}
async function fetchPool(pool) {
  try {
    const data = await fetchJson(GECKO_BASE + "/networks/" + NETWORK + "/pools/" + pool);
    return data.data ? normalizePool(data.data) : null;
  } catch { return null; }
}
async function fetchCandles(pool, aggregateMin) {
  const url = GECKO_BASE + "/networks/" + NETWORK + "/pools/" + pool +
    "/ohlcv/minute?aggregate=" + aggregateMin + "&limit=" + TA.candleLimit;
  const data = await fetchJson(url);
  const list = data?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return null;
  return list.map(([ts, open, high, low, close, volume]) =>
    ({ ts: ts * 1000, open, high, low, close, volume }))
    .filter((c) => [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0))
    .sort((a, b) => a.ts - b.ts);
}

// GMGN OpenAPI resmi: GET /v1/market/rank, header X-APIKEY, query
// timestamp (detik) + client_id (UUID) tiap request. chain=robinhood
// dilaporkan didukung; tanpa key / error / chain tidak didukung ->
// null dan screening tetap GeckoTerminal (fallback dinyatakan di log).
async function fetchGmgnRank(interval) {
  if (!GMGN_API_KEY) return null;
  const params = new URLSearchParams({
    chain: "robinhood", interval, limit: "100", order_by: "volume",
    timestamp: String(Math.floor(Date.now() / 1000)),
    client_id: crypto.randomUUID(),
  });
  const res = await fetch(GMGN_BASE + "/v1/market/rank?" + params, {
    headers: { "X-APIKEY": GMGN_API_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    // 429 GMGN: leaky bucket per plan; request berulang selama cooldown
    // memperpanjang ban. Baca reset dari header X-RateLimit-Reset atau
    // body reset_at; log hanya code/message, tidak pernah key.
    let code = null, message = null, resetAtMs = null;
    try {
      const body = await res.json();
      code = body?.code ?? body?.error?.code ?? null;
      message = body?.message ?? body?.error?.message ?? body?.msg ?? null;
      const ra = body?.reset_at ?? body?.data?.reset_at ?? body?.error?.reset_at;
      if (ra != null) resetAtMs = Number(ra) > 1e12 ? Number(ra) : Number(ra) * 1000;
    } catch { /* body bukan JSON */ }
    const hdr = res.headers.get("x-ratelimit-reset");
    if (resetAtMs === null && hdr) {
      const n = Number(hdr);
      if (Number.isFinite(n) && n > 0) resetAtMs = n > 1e12 ? n : n * 1000;
      else { const t = Date.parse(hdr); if (Number.isFinite(t)) resetAtMs = t; }
    }
    const err = new Error("GMGN HTTP " + res.status +
      (code ? " " + code : "") + (message ? ": " + String(message).slice(0, 120) : ""));
    err.status = res.status; err.resetAtMs = resetAtMs;
    throw err;
  }
  const data = await res.json();
  return { rank: extractGmgnRank(data), shape: gmgnShape(data) };
}
// Bentuk respons rank GMGN bervariasi: data.rank, data.data.rank
// (bersarang), rank top-level, atau data langsung array. Hanya array
// yang diterima; objek data tidak boleh menutupi rank di tempat lain.
export function extractGmgnRank(body) {
  const candidates = [body?.data?.rank, body?.data?.data?.rank, body?.rank, body?.data];
  for (const c of candidates) if (Array.isArray(c)) return c;
  return null;
}
// Bentuk aman untuk diagnosis: nama kunci saja, tanpa nilai/key.
export function gmgnShape(body) {
  const keys = (o) => (o && typeof o === "object" && !Array.isArray(o))
    ? Object.keys(o).slice(0, 12).join(",") : "-";
  return "top=[" + keys(body) + "] data=[" + keys(body?.data) + "]" +
    " data.data=[" + keys(body?.data?.data) + "]";
}
// Overlay GMGN per mint: holders/top10/rug/smart-money bila field ada.
// Field tidak diasumsikan: hanya yang terbaca angka yang dipakai.
export function gmgnOverlay(rankList) {
  const map = new Map();
  for (const t of rankList || []) {
    const addr = (t.address || t.token_address || "").toLowerCase();
    if (!addr) continue;
    map.set(addr, {
      holders: num(t.holder_count ?? t.holders),
      top10Pct: num(t.top_10_holder_rate) !== null
        ? (num(t.top_10_holder_rate) <= 1 ? num(t.top_10_holder_rate) * 100 : num(t.top_10_holder_rate))
        : null,
      rugRatio: num(t.rug_ratio),
      smartMoney: num(t.smart_degen_count),
      volumeUsd: num(t.volume),
      marketCapUsd: num(t.market_cap ?? t.marketcap),
    });
  }
  return map;
}

// ---------------------------------------------------------------- tick
async function runTick() {
  const nowMs = Date.now();
  if (!acquireLock(LOCK_PATH)) {
    console.log(JSON.stringify({ ts: iso(nowMs), locked: true }));
    return;
  }
  try {
    const state = loadState(nowMs);
    state.ticks += 1; state.lastTickAt = nowMs;
    const events = [];
    let rawPools = [], discoveryError = null, discoveryCounts = null, discoveryPartial = null;
    try {
      const disc = await fetchDiscoveryPools();
      rawPools = disc.pools; discoveryCounts = disc.counts;
      if (disc.errors.length) discoveryPartial = disc.errors.join("; ");
    } catch (e) { discoveryError = e.message; }
    const byPool = new Map();
    for (const raw of rawPools) {
      const c = normalizePool(raw);
      if (c) byPool.set(c.pool, c);
    }

    // --- kelola posisi terbuka ---
    for (const pos of [...state.positions]) {
      let cand = byPool.get(pos.pool) || null;
      if (!cand) cand = await fetchPool(pos.pool);
      const price = cand ? cand.priceUsd : null;
      if (cand) {
        pos.lastVolume5mUsd = cand.volume5mUsd;
        pos.lastReserveUsd = cand.liquidityUsd;
      }
      if (price === null) {
        if (nowMs - pos.entryTs >= EX.timestopMinutes * 60000 && pos.lastPriceUsd) {
          const close = recordClose(state, pos, pos.lastPriceUsd, "TIMESTOP", nowMs);
          events.push({ type: "close", pool: pos.pool, reason: "TIMESTOP", pnlPct: close.pnlPct, note: "harga tidak tersedia" });
        } else { pos.lastFeeTs = nowMs; events.push({ type: "no-price", pool: pos.pool }); }
        continue;
      }
      pos.lastPriceUsd = price;
      accrueFee(pos, price, pos.lastVolume5mUsd, pos.lastReserveUsd, nowMs);
      pos.lastValueUsd = r4(positionValue(pos, price, 1));
      pos.lastValueSensitivityUsd = r4(positionValue(pos, price, 0.5));
      const exit = checkExit(pos, price, nowMs);
      if (exit) {
        const close = recordClose(state, pos, price, exit.reason, nowMs);
        events.push({ type: "close", pool: pos.pool, name: pos.name, reason: exit.reason,
          pnlPct: close.pnlPct, pnlSensitivityPct: close.pnlSensitivityPct, feesUsd: close.feesUsd });
      }
    }

    // --- scan entry ---
    const scan = { v4Pools: rawPools.length, discovery: discoveryCounts,
      discoveryPartial, screened: 0, passedScreening: 0,
      taChecked: 0, watching: 0, opened: 0, rejected: {} };
    const reject = (r) => { scan.rejected[r] = (scan.rejected[r] || 0) + 1; };
    for (const [mint, w] of Object.entries(state.watch))
      if (nowMs - w.sinceTs > TA.watchExpiryMinutes * 60000) delete state.watch[mint];

    let gmgnMap = null, gmgnError = null, gmgnRankCount = null, gmgnShapeStr = null;
    const gmgnCooldown = state.gmgnCooldownUntil && nowMs < state.gmgnCooldownUntil;
    if (GMGN_API_KEY && !state.entriesStopped && !gmgnCooldown) {
      try {
        // Satu panggilan per tick (interval 1h) untuk overlay
        // holders/top10/rug — hemat leaky bucket GMGN.
        const { rank: rank1, shape } = await fetchGmgnRank("1h");
        gmgnShapeStr = shape;
        gmgnRankCount = Array.isArray(rank1) ? rank1.length : null;
        gmgnMap = gmgnOverlay(rank1 || []);
        state.gmgnCooldownUntil = null;
      } catch (e) {
        gmgnError = e.message;
        if (e.status === 429) {
          // Jangan panggil lagi selama cooldown: request berulang
          // memperpanjang ban GMGN. Tanpa info reset: default 10 menit.
          state.gmgnCooldownUntil = e.resetAtMs && e.resetAtMs > nowMs
            ? e.resetAtMs : nowMs + 10 * 60000;
        }
      }
    }
    const fmtHM = (ms) => new Date(ms).toTimeString().slice(0, 5);
    scan.gmgnRankCount = gmgnRankCount;
    scan.gmgnShape = gmgnShapeStr;
    scan.gmgn = !GMGN_API_KEY ? "tanpa-key"
      : gmgnMap && gmgnRankCount === null
        ? "aktif:rank-tidak-terbaca " + (gmgnShapeStr || "")
      : gmgnMap && gmgnRankCount === 0 ? "aktif:rank-kosong"
      : gmgnMap ? "aktif:" + gmgnMap.size + "/" + gmgnRankCount
      : state.gmgnCooldownUntil && nowMs < state.gmgnCooldownUntil
        ? "cooldown sampai " + fmtHM(state.gmgnCooldownUntil) + (gmgnError ? " (" + gmgnError + ")" : "")
        : "gagal:" + gmgnError;
    if (!state.entriesStopped && !discoveryError) {
      const passing = [];
      for (const cand of byPool.values()) {
        scan.screened++;
        const reasons = screeningReject(cand);
        if (reasons.length) { reasons.forEach(reject); continue; }
        if (gmgnMap) {
          const g = gmgnMap.get((cand.mint || "").toLowerCase());
          cand.gmgn = g || null;
          if (g) {
            if (g.top10Pct !== null && g.top10Pct > 40) { reject("gmgn-top10>40"); continue; }
            if (g.rugRatio !== null && g.rugRatio > 0.3) { reject("gmgn-rug>0.3"); continue; }
            if (g.holders !== null && g.holders < 300) { reject("gmgn-holders<300"); continue; }
          }
        }
        scan.passedScreening++;
        passing.push(cand);
      }
      // Satu pool per mint volume 24j terbesar; urut mcap terbesar dulu
      // (play sumber: mcap makin besar makin baik), volume 24j tie-break.
      const best = pickBestPoolPerMint(passing)
        .sort((a, b) => (b.mcapProxyUsd - a.mcapProxyUsd) ||
          ((b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)))
        .slice(0, 8);
      for (const cand of best) {
        if (state.positions.length >= MAX_OPEN) { reject("max-open"); continue; }
        if (state.positions.some((p) => p.pool === cand.pool)) { reject("pool-open"); continue; }
        const last = state.lastEntryByPool[cand.pool];
        if (last !== undefined && nowMs - last < DEDUP_MS) { reject("dedup"); continue; }
        scan.taChecked++;
        let candles5 = null, candles15 = null;
        try {
          candles5 = await fetchCandles(cand.pool, 5);
          await sleep(400);
          candles15 = await fetchCandles(cand.pool, 15);
        } catch (e) { reject("candle-gagal"); continue; }
        const ta5 = candles5 ? analyzeTa(candles5) : null;
        const ta15 = candles15 ? analyzeTa(candles15) : null;
        if (!ta5) { reject("candle<25"); continue; }
        const uptrend = ta5.uptrend || (ta15 ? ta15.uptrend : false);
        if (!uptrend) { reject("bukan-uptrend"); delete state.watch[cand.mint]; continue; }
        const breakout = ta5.breakout || (ta15 ? ta15.breakout : false);
        const watched = state.watch[cand.mint];
        if (breakout && !watched) {
          state.watch[cand.mint] = { pool: cand.pool, name: cand.name, sinceTs: nowMs };
          scan.watching++;
          events.push({ type: "watch-breakout", pool: cand.pool, name: cand.name });
          continue;
        }
        const reentered = ta5.reentered || (ta15 ? ta15.reentered : false);
        if (!watched) { reject("belum-breakout"); continue; }
        if (!reentered) { scan.watching++; continue; }
        const range = fibRange(ta5, cand.priceUsd);
        if (!range) { reject("fib-tidak-valid"); continue; }
        const feeTierPct = feeTierFor(ta5.volatilityPct);
        const pos = openPosition(state, cand, ta5, ta15, range, feeTierPct, nowMs);
        if (!pos) { reject("no-cash/max-open"); continue; }
        delete state.watch[cand.mint];
        scan.opened++;
        events.push({ type: "open", pool: cand.pool, name: cand.name, feeTierPct,
          minPriceUsd: range.minPrice, maxPriceUsd: range.maxPrice,
          volume5mUsd: cand.volume5mUsd, buyRatioPct: r4(cand.buyRatioPct) });
        await sleep(400);
      }
    }
    scan.watching += Object.keys(state.watch).length;
    state.lastScan = { ts: nowMs, iso: iso(nowMs), ...scan, discoveryError };
    const two = maybeTriggerVerdict(state, nowMs);
    if (two) events.push({ type: "verdict", status: two.status, note: state.verdict.note });
    saveState(state);
    console.log(JSON.stringify({
      ts: iso(nowMs), tick: state.ticks, equityUsd: r4(equity(state)),
      cashUsd: state.cashUsd, open: state.positions.length,
      closes: state.closes.length, watch: Object.keys(state.watch).length,
      scan, events,
    }));
  } finally { releaseLock(LOCK_PATH); }
}

// ---------------------------------------------------------------- CLI
function runStatus() {
  const state = loadState(Date.now());
  const two = verdictTwoModel(state.closes);
  console.log("Uyar LP paper bot (Uniswap v4 Robinhood Chain) — status");
  console.log("Start: " + state.startedAtIso + " | Tick: " + state.ticks +
    " | Ekuitas: $" + equity(state).toFixed(2) + " | Kas: $" + state.cashUsd +
    " | Terbuka: " + state.positions.length + " | Close: " + state.closes.length +
    "/" + CFG.verdict.closes + " | Watch breakout: " + Object.keys(state.watch).length);
  for (const p of state.positions)
    console.log("  OPEN " + p.name + " range $" + p.minPriceUsd.toPrecision(4) + "-$" +
      p.maxPriceUsd.toPrecision(4) + " nilai $" + p.lastValueUsd + " fee $" + r4(p.feesAccruedUsd));
  console.log("Utama: WR " + (two.main.wr * 100).toFixed(1) + "% PF " + two.main.pf +
    " mean " + (two.main.meanPct * 100).toFixed(2) + "% | Fee setengah: WR " +
    (two.sens.wr * 100).toFixed(1) + "% PF " + two.sens.pf + " mean " +
    (two.sens.meanPct * 100).toFixed(2) + "% | Status: " + two.status);
  if (state.lastScan) console.log("Scan terakhir: " + JSON.stringify(state.lastScan));
}
function runSelfTest() {
  let passed = 0, failed = 0;
  const failures = [];
  const t = (name, fn) => {
    try { const r = fn(); if (r === true) passed++; else { failed++; failures.push(name + " => " + r); } }
    catch (e) { failed++; failures.push(name + " => THROW " + e.message); }
  };
  const eq = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
  const NOW = 1800000000000;
  const mkCandles = () => {
    const out = [];
    let price = 100;
    for (let i = 0; i < 60; i++) {
      const open = price; price = price * 1.004;
      out.push({ ts: NOW + i * 300000, open, high: price * 1.002, low: open * 0.998, close: price, volume: 1000 });
    }
    const open = price; price = price * 1.06;
    out.push({ ts: NOW + 60 * 300000, open, high: price * 1.001, low: open * 0.999, close: price, volume: 5000 });
    const open2 = price; price = price * 0.96;
    out.push({ ts: NOW + 61 * 300000, open: open2, high: open2, low: price * 0.999, close: price, volume: 3000 });
    return out;
  };
  t("emaSeries konstan", () => eq(emaSeries([5, 5, 5], 50)[2], 5));
  t("bollinger upper>mean>lower", () => {
    const bb = bollinger(Array.from({ length: 20 }, (_, i) => 100 + (i % 2 ? 1 : -1)), 20, 2);
    return bb !== null && bb.upper > bb.mean && bb.lower < bb.mean;
  });
  t("analyzeTa uptrend + breakout + reentered", () => {
    const ta = analyzeTa(mkCandles());
    return ta !== null && ta.uptrend && ta.breakout && ta.reentered
      ? true : JSON.stringify(ta && { u: ta.uptrend, b: ta.breakout, r: ta.reentered, pctB: ta.pctB });
  });
  t("analyzeTa candle kurang = null", () => analyzeTa(mkCandles().slice(0, 10)) === null);
  t("fibRange valid", () => {
    const ta = analyzeTa(mkCandles());
    const range = fibRange(ta, ta.close);
    return range !== null && range.maxPrice <= ta.close && range.minPrice > ta.swingLow;
  });
  t("clValue di atas max = deposit", () => eq(clValueUsd(30, 80, 100, 120), 30));
  t("clValue tidak di atas deposit", () => {
    for (const p of [10, 50, 79, 80, 90, 99, 100, 150])
      if (clValueUsd(30, 80, 100, p) > 30 + 1e-9) return p;
    return true;
  });
  t("clValue di min = base penuh", () => {
    const L = 30 / (Math.sqrt(100) - Math.sqrt(80));
    return eq(clValueUsd(30, 80, 100, 80), L * (1 / Math.sqrt(80) - 1 / Math.sqrt(100)) * 80, 1e-9);
  });
  const mkCand = (over = {}) => ({
    pool: "0xpool", name: "TEST / WETH", dexId: DEX_ID, mint: "0xmint",
    priceUsd: 0.1, volume5mUsd: 8000, volume1hUsd: 120000, volume24hUsd: 900000,
    tx5m: { buys: 30, sells: 20, uniqueTraders: 40 },
    tx1h: { buys: 300, sells: 200, uniqueTraders: 200 },
    liquidityUsd: 100000, marketCapUsd: 500000, fdvUsd: 600000,
    mcapProxyUsd: 500000, mcapIsFdvProxy: false, ...over,
  });
  t("screening lolos spek Uyar", () => screeningReject(mkCand()).length === 0);
  t("screening vol5m <5k gagal", () => screeningReject(mkCand({ volume5mUsd: 4000 })).includes("vol5m<5k"));
  t("screening vol1h <50k gagal", () => screeningReject(mkCand({ volume1hUsd: 40000 })).includes("vol1h<50k"));
  t("screening tx <100 gagal", () =>
    screeningReject(mkCand({ tx1h: { buys: 40, sells: 30, uniqueTraders: 50 } })).includes("tx-buy-sell<100"));
  t("screening bukan v4 gagal", () => screeningReject(mkCand({ dexId: "uniswap-v3-robinhood" })).includes("bukan-uniswap-v4"));
  t("screening wash trader unik gagal", () =>
    screeningReject(mkCand({ tx1h: { buys: 300, sells: 200, uniqueTraders: 12 } })).includes("trader-unik<30"));
  t("pickBestPoolPerMint volume 24j terbesar", () => {
    const best = pickBestPoolPerMint([
      mkCand({ pool: "a", mint: "m", volume24hUsd: 100 }),
      mkCand({ pool: "b", mint: "m", volume24hUsd: 300 }),
      mkCand({ pool: "c", mint: "n", volume24hUsd: 50 }),
    ]);
    return best.length === 2 && best.find((x) => x.mint === "m").pool === "b";
  });
  t("checkExit OOR atas / SL / timestop", () => {
    const pos = { depositUsd: 30, entryPriceUsd: 100, minPriceUsd: 80, maxPriceUsd: 100,
      feesAccruedUsd: 1, entryTs: NOW };
    const oor = checkExit(pos, 101, NOW + 600000);
    const sl = checkExit(pos, 30, NOW + 600000);
    const ts = checkExit(pos, 99, NOW + 61 * 60000);
    const none = checkExit(pos, 99, NOW + 30 * 60000);
    return (oor && oor.reason === "OOR_ATAS" && sl && sl.reason === "SL" &&
      ts && ts.reason === "TIMESTOP" && none === null)
      ? true : JSON.stringify({ oor, sl, ts, none });
  });
  t("accrueFee in-range saja", () => {
    const pos = { depositUsd: 30, minPriceUsd: 80, maxPriceUsd: 100, feeTierPct: 1,
      feesAccruedUsd: 0, entryTs: NOW, lastFeeTs: NOW };
    const d = accrueFee(pos, 90, 10000, 100000, NOW + 5 * 60000);
    return eq(d, (10000 / 5) * 5 * 0.01 * (30 / 100000), 1e-12) &&
      accrueFee(pos, 110, 10000, 100000, NOW + 10 * 60000) === 0;
  });
  t("feeTier liar vs tenang", () => feeTierFor(10) === FM.wildTierPct && feeTierFor(2) === FM.calmTierPct);
  t("mergeDiscovery dedup + counts", () => {
    const mk = (a) => ({ attributes: { address: a } });
    const { pools, counts } = mergeDiscovery({
      top24h: [mk("0x1"), mk("0x2")], trending: [mk("0x2"), mk("0x3")], baru: [mk("0x4")],
    });
    return pools.length === 4 && counts.top24h === 2 && counts.trending === 2 && counts.baru === 1;
  });
  t("extractGmgnRank empat bentuk", () => {
    const item = { address: "0xabc" };
    return extractGmgnRank({ data: { rank: [item] } })[0] === item &&
      extractGmgnRank({ data: { data: { rank: [item] } } })[0] === item &&
      extractGmgnRank({ data: { code: 0 }, rank: [item] })[0] === item &&
      extractGmgnRank({ data: [item] })[0] === item &&
      extractGmgnRank({ data: { foo: 1 } }) === null &&
      gmgnShape({ code: 0, data: { foo: 1 } }).includes("data=[foo]");
  });
  t("verdictTwoModel pass/fail", () => {
    const mk = (p, s) => ({ pnlUsd: p, pnlSensitivityUsd: s, pnlPct: p / 30, pnlSensitivityPct: s / 30 });
    const good = Array.from({ length: 20 }, () => mk(1, 0.6)); good.push(mk(-2, -2.2));
    const bad = Array.from({ length: 10 }, () => mk(-2, -2.2));
    return verdictTwoModel(good).status === "pass" && verdictTwoModel(bad).status === "fail";
  });
  console.log("self-test: " + passed + " lolos, " + failed + " gagal");
  for (const f of failures) console.log("  GAGAL: " + f);
  if (failed > 0) process.exitCode = 1;
}

const mode = process.argv[2] || "tick";
if (mode === "tick") {
  runTick().catch((e) => { console.error("tick gagal:", e.stack || e.message); process.exitCode = 1; });
} else if (mode === "status" || mode === "verdict") {
  runStatus();
} else if (mode === "self-test") {
  runSelfTest();
} else {
  console.error("Mode tidak dikenal: " + mode + " (tick|status|verdict|self-test)");
  process.exitCode = 1;
}
