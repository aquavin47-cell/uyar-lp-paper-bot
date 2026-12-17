# Uyar LP Paper Bot — Uniswap v4, Robinhood Chain

Bot **paper/dry-run saja**: tanpa wallet, tanpa private key, tanpa transaksi,
tanpa live. Pengganti youngpool atas perintah Mulyo "ganti youngpool dengan
ini" lalu "kita ganti chain cari yang masih basah" — play Uyar121 tetap di
Uniswap v4, **bukan** adaptasi Meteora DLMM Solana.

## Kenapa Robinhood Chain

Data DefiLlama Uniswap v4 (crawl ~8 hari sebelum 17 Des 2026):

| Chain | TVL v4 | Fees 30d | Catatan |
|---|---|---|---|
| **Robinhood Chain** | $91,25jt | $10jt | Volume 30d $5,601M, fee/TVL tertinggi di chain besar, memecoin ~79% volume, launchpad Pons/Pools.trade. Chain ID 4663, gas ETH, blok ~250ms |
| Elysium | $9,05jt | $1,7jt | Basah tapi kecil, risiko chain/liquidity lebih tinggi |
| Ink | $6,59jt | $367rb | Basah tapi kecil |
| Base | $78,34jt | $1,39jt | Besar tapi fee/TVL jauh lebih kering |
| BSC | $36,42jt | $2,59jt | Kering dibanding Robinhood |

Rekomendasi utama Robinhood Chain. Elysium/Ink alternatif basah tapi
TVL-nya sepersepuluh, jadi satu whale/launchpad mati dampaknya besar.
Fallback bila data Robinhood tidak andal: Elysium (network GeckoTerminal
`elysium` terprobe ada), lalu Ink (`ink`) — ganti `chain.geckoNetwork` +
`chain.dexId` di config.json = run baru.

## Play sumber (Uyar121, post 10 Agu 2026)

- Screening GMGN TF 5m/15m + DexScreener token pump.
- Volume 5m >10k (pasar sepi >5k — **Mulyo memilih ambang 5k**),
  volume 1h >=100k (sepi >50k), total transaksi buy+sell >100,
  market cap >100k, makin besar makin baik.
- Chart uptrend, TF 5m/15m menembus Bollinger Band atas; entry menunggu
  candle hijau panjang menembus BB atas lalu harga turun kembali masuk BB,
  tren tetap uptrend. Indikator EMA50, Supertrend, BB, BB%.
- Fibonacci low terendah ke high terbaru: max price di garis fib
  merah/oranye, min price sampai support/seperlunya.
- Fee tier tinggi untuk chart liar (Uniswap v4 5–25%, tenang >=3%).
- Pool diurut volume 24 jam terbesar, bukan TVL; skip pool tanpa
  transaksi orang lain.
- Exit secukupnya; bila yakin tunggu OOR di atas.

## Adaptasi paper yang eksplisit

- **Data nyata terprobe 17 Des 2026**: GeckoTerminal network `robinhood`,
  dex `uniswap-v4-robinhood` (pool, volume m5/h1/h24, transaksi buy/sell +
  trader unik, reserve USD, FDV, OHLCV aggregate 5 dan 15 menit).
  DexScreener chain `robinhood` label `v4` terkonfirmasi ada.
- **Keterbatasan data jujur**: holders, top10, dev %, bots, dan fee tier
  v4 tidak tersedia dari API publik ini. Market cap sering `null`, jadi
  FDV dipakai sebagai proxy dan dilabeli di thesis. Anti-wash pengganti:
  trader unik 1h >= 30 dan tx buy+sell >100 — pool v4 volume teratas saat
  probe terlihat wash/duplikat ($60jt volume, belasan tx), filter ini yang
  membuangnya.
- **Fee tier diasumsikan**: chart liar (volatilitas ATR >=8%) 5%, tenang
  1% — lebih konservatif dari klaim sumber 5–25%/>=3%. Sensitivitas
  verdict memakai fee setengah; lolos model utama tapi gagal sensitivitas
  = bergantung asumsi fee, tidak lanjut live.
- **Posisi**: single side quote di bawah harga, range fib (max level
  0,618 tidak di atas harga entry, min level 0,236/support), nilai
  concentrated-liquidity eksak, fee terakru dari volume 5m pool nyata x
  tier asumsi x share likuiditas (deposit/reserve), hanya in-range.
- **Modal paper $300** (setara kasar 2 SOL / 0,1 ETH), posisi $30,
  maks 4 terbuka, dedup pool 6 jam.
- **Exit**: OOR atas (harga menembus max fib +0,5%) = TP, SL -12% nilai
  posisi, timestop 60 menit (fast out).
- **Verdict**: 30 close atau 14 hari, total stop ekuitas < $210. Bar
  lolos dinyatakan di awal: WR >40% + PF >1,2 model utama DAN
  sensitivitas fee-setengah mean >= -1%/trade.
- **Backtest**: tidak dilakukan. Candle historis per pool v4 Robinhood
  dari API publik terbatas dan universe pool-nya survivorship-biased
  (pool mati hilang dari daftar), jadi backtest cepat akan mengarang
  keyakinan. Paper-forward saja, verdict yang menilai.

## Pasang di VPS

```bash
mkdir -p /home/ubuntu/uyar-lp-paper-bot
cd /home/ubuntu/uyar-lp-paper-bot
# salin bot.mjs + config.json ke folder ini, lalu:
node --check bot.mjs && echo OK bot.mjs
node bot.mjs self-test
node bot.mjs tick
node bot.mjs status
```

Cron tick tiap 5 menit:

```bash
(crontab -l 2>/dev/null; echo '*/5 * * * * cd /home/ubuntu/uyar-lp-paper-bot && /usr/bin/node bot.mjs tick >> bot.log 2>&1') | crontab -
crontab -l
```

## Mini app pantau (port 8792)

`miniapp.mjs` adalah dashboard read-only tanpa dependensi: ekuitas/kas,
tick + scan terakhir (termasuk status GMGN dan reject teratas), posisi
terbuka, watch breakout, riwayat close (WR/PF/mean dua model), dan
progres verdict 30 close/14 hari + total stop. Auto-refresh 30 detik,
mobile-friendly, tidak ada tombol eksekusi/ubah config. Port 8792 —
8788 milik NIXON, 8791 bekas youngpool, keduanya tidak dipakai.

Pasang di VPS (setelah miniapp.mjs masuk repo):

```bash
cd /home/ubuntu/uyar-lp-paper-bot
git pull
node --check miniapp.mjs && echo OK miniapp.mjs
pm2 start miniapp.mjs --name uyar-miniapp
pm2 save
curl -s http://localhost:8792/ | head -5
pm2 status
```

Buka dari HP lewat tunnel/port-forward yang sama seperti mini app
sebelumnya, arahkan ke port 8792. Bila state.json belum ada, halaman
menampilkan "Menunggu tick pertama" dan terisi sendiri setelah tick
pertama bot jalan.

## Tutup youngpool (dijalankan Mulyo)

Verdict youngpool berhenti tanpa kesimpulan begitu ditutup — itu
konsekuensi penggantian ini.

```bash
crontab -l | grep -v youngpool | crontab -
pm2 stop youngpool-miniapp youngpool-tunnel
pm2 delete youngpool-miniapp youngpool-tunnel
mkdir -p /home/ubuntu/arsip-youngpool
cp /home/ubuntu/youngpool-sol-bot/youngpool-sol-state.json /home/ubuntu/arsip-youngpool/ 2>/dev/null || cp /home/ubuntu/youngpool-sol-bot/bot/youngpool-sol-state.json /home/ubuntu/arsip-youngpool/
ls -la /home/ubuntu/arsip-youngpool/
crontab -l
pm2 status
```

Sesuaikan path state youngpool dengan lokasi sebenarnya di VPS bila
perintah `cp` pertama gagal; jangan hapus folder youngpool sebelum state
terarsip dan terverifikasi.

## GMGN API key (opsional)

Bot mendukung `GMGN_API_KEY` dari file `.env` di folder bot (atau
environment). Bila ada, screening ditambah overlay GMGN OpenAPI resmi
(`https://openapi.gmgn.ai/v1/market/rank`, header `X-APIKEY`, query
`timestamp` + `client_id` UUID tiap request, `chain=robinhood`,
interval 1h saja, satu panggilan per tick untuk hemat rate limit): token yang cocok mint-nya kena gate tambahan
top10 >40% tolak, rug ratio >0,3 tolak, holders <300 tolak, bila field
itu tersedia di respons. Endpoint terprobe hidup 17 Des 2026 (401 tanpa
key); dukungan chain Robinhood dilaporkan dokumentasi/skill GMGN, tapi
belum terverifikasi dengan key asli — bila API menolak chain atau error,
bot mencatat `gmgn: gagal:...` di log scan dan tetap jalan dengan
GeckoTerminal saja. Tanpa key: `gmgn: tanpa-key`, screening
GeckoTerminal penuh.

Rate limit GMGN memakai leaky bucket per plan (Free 5/5, Plus 20/20,
Pro 50/50). Tick pertama di VPS 17 Des 2026 kena HTTP 429. Penanganan:
bot hanya memanggil GMGN sekali per tick; bila kena 429
(`RATE_LIMIT_EXCEEDED`/`RATE_LIMIT_BANNED`), bot membaca
`X-RateLimit-Reset`/`reset_at`, menyimpan `gmgnCooldownUntil` di state,
dan tidak memanggil GMGN sama sekali selama cooldown — request berulang
selama cooldown memperpanjang ban 5 detik tiap kali sampai 5 menit.
Tanpa info reset, cooldown default 10 menit. Status scan tampil
`gmgn: cooldown sampai HH:MM` beserta code/message error (tanpa key).
Setelah cooldown lewat, tick berikutnya mencoba lagi otomatis.

Cara mengisi di VPS (key hanya di VPS, jangan lewat chat/GitHub):

```bash
cd /home/ubuntu/uyar-lp-paper-bot
printf 'GMGN_API_KEY=\n' > .env
nano .env
chmod 600 .env
node bot.mjs tick
```

Isi key setelah tanda `=` di nano, simpan, lalu cek log tick: field
`scan.gmgn` harus `aktif:<jumlah token>`. Bila `gagal:...`, key/chain
belum diterima API dan bot tetap jalan fallback GeckoTerminal.
