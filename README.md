# TikTok LIVE Studio Linux port

Eksperimen porting TikTok LIVE Studio 1.41.2 ke Linux menggunakan Electron
Linux dan MediaSDK resmi yang dijalankan melalui Wine.

## Status

- Bootstrap Electron Linux dan shim native berada di `port/.../linux-shim/`.
- MediaSDK resmi berhasil dimuat melalui helper Node Windows di Wine.
- Inisialisasi MediaSDK, enumerasi kamera UVC, format kamera, encoder video,
  dan rekomendasi live berhasil diuji pada mesin pengembangan.
- Audio WASAPI resmi berhasil menerima endpoint Wine/PipeWire dan menghasilkan
  frame audio serta paket audio pertama melalui pipeline MediaSDK.
- Login TikTok tetap wajib dilakukan dari UI resmi.
- Preview penuh, semua plugin native, dan live sungguhan belum diverifikasi.

## Menjalankan checkout pengembangan

Artefak resmi dan runtime besar tidak disertakan di repository ini. Checkout
lokal harus memiliki layout hasil ekstraksi berikut:

```text
port/tiktok-live-studio/       # app + Electron Linux executable
runtime/wine/                  # Wine runtime
runtime/node-win/              # Windows Node runtime
runtime/wineprefix/            # Wine prefix
runtime/mediasdk-win/          # DLL pendukung MediaSDK
```

Setelah layout tersedia:

```bash
./run.sh
```

`run.sh` memberi fallback endpoint audio Wine yang terdeteksi pada mesin
pengembangan. Endpoint dapat dioverride tanpa mengubah kode:

```bash
TLS_WINE_AUDIO_INPUT_ID='{endpoint-id}' \
TLS_WINE_AUDIO_OUTPUT_ID='{endpoint-id}' \
./run.sh
```

Jalankan executable dengan nama `tiktok-live-studio`, bukan `electron`, agar
Electron menganggap aplikasi sebagai packaged app dan memuat renderer resmi
dari `resources/app`.

## Catatan

Installer TikTok, executable/DLL resmi, Electron binary, Wine, Node, dan hasil
ekstraksi dikecualikan dari Git karena ukurannya besar dan sebagian merupakan
artefak proprietary pihak ketiga. Gunakan hanya salinan yang diperoleh secara
resmi dan sesuai lisensi yang berlaku.
