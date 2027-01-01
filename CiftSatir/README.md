# ÇiftSatır

İngilizce öğrenmek için **çift altyazı** tarayıcı eklentisi.
Üstte İngilizce cümle, altında Türkçe çevirisi. İngilizce kelimelere tıklayınca
video durur ve kelime paneli açılır: anlam, kelime türü, US/UK telaffuz, kelimenin
geçtiği gerçek altyazı cümlesi ve 3 örnek cümle. Beğendiğin kelimeleri **☆** ile
kaydedersin; kaydedilenler hem eklentide hem öğrenme sitesinde aynı kütüphanede
görünür.

Hedef tarayıcı: **Opera GX** (Chromium tabanlı, Manifest V3).

## Kurulum

1. Opera GX'te `opera://extensions` adresini aç.
2. Sağ üstten **Geliştirici modu**'nu aç.
3. **Paketlenmemiş öğe yükle** ile `manifest.json` dosyasını içeren ÇiftSatır klasörünü seç.
4. Kod değiştirdikçe eklenti kartındaki **Yenile** düğmesine bas ve sekmeyi yenile.

ÇiftSatır kısayolu https://ciftsatir.vercel.app/#anasayfa adresini açar.

## Duraklatma, döküm, site anahtarı, kelime listesi

- **Cümle sonunda duraklat** (menü veya `P`): her İngilizce satır bitmeden video durur, oynata basınca sıradaki satıra geçilir. Satırın sonu bilinmeyen canlı kaynaklarda (Netflix, ekrandan okunan altyazı) çalışmaz. Kod: `content/auto-pause.js`.
- **Altyazı dökümü** (menü veya `V`): bütün satırlar videonun yanında listelenir; satıra tıklayınca o ana gidilir. Canlı kaynaklarda yalnızca ekrandaki satır vardır. Kod: `content/transcript.js`.
- **Bu sitede çalışsın** (menü): kapatılan sitede altyazı gösterilmez, logo kalır. Liste `disabledSites` ayarındadır. Oynatıcı başka bir sitenin çerçevesindeyse üstteki site sayılır. Ağ yakalama betiği kapalı sitede de sayfada yüklü kalır.
- **Kaydettiğim kelimeler**: arama, sıralama (en yeni, en eski, A–Z), silme, Anki (`.tsv`) ve JSON indirme. Kod: `shared/word-export.js`.
- Testler: `test/features-check.js`, `test/features-live-check.js`.

## Ayar menüsü

Ayar menüsü videonun üstündeki ÇiftSatır logosundan açılır (YouTube'da oynatıcının alt çubuğunda, diğer sitelerde videonun sol üst köşesinde). Tarayıcı çubuğundaki eklenti simgesi yalnızca ÇiftSatır sitesini açar. Kod: `content/player-menu.js`; menünün kendisi `ui/popup.html`.

Logo her videoya konmaz. Kural `content/logo-rules.js` dosyasındadır, testi `test/logo-check.js`:

- Instagram, TikTok, Threads, Snapchat, Pinterest gibi kısa video sitelerinde eklenti hiç çalışmaz.
- X, Facebook, Reddit, LinkedIn, WhatsApp, Twitch, Meet gibi sitelerde yalnızca İngilizce altyazısı bulunan videoda çıkar.
- Diğer sitelerde dikey videoya, 1 dakikadan kısa videoya ve kamera görüntüsüne konmaz; videoda altyazı varsa konur.

## Altyazının yeri

Altyazıyı videoda tutup istediğin yere sürükle. Yeri kaydedilir; tam ekranda, pencere boyutu değişince ve sonraki videolarda aynı kalır. Menüdeki Alt / Orta / Üst düğmeleri hazır konumlara döndürür. Ayarlar: `position: 'custom'`, `posX`, `posY` (görüntüye göre 0–1). Test: `test/drag-check.js`.

## Kelimenin üstüne gelince (1.9.0)

Menü → Görünüm ve renkler: fareyle üstüne gelinen kelimenin yazı rengi, arkasındaki kutunun rengi ve belirginliği (0 = kutu yok) seçilir. Ayarlar: `hoverTextColor`, `hoverColor`, `hoverOpacity`.

## Hareketler (1.8.0)

- Tıklanan kelime altyazıdan kartın başlığına uçar, kart o kelimeden açılır; kapanırken kısa bir geçişle kaybolur.
- Altyazı satırları birden belirmek yerine yumuşakça gelir. Örnek cümleler beklenirken iskelet, gelince sırayla görünür.
- Yıldızlama, dinleme ve popup sayfaları da aynı hareket dilini kullanır. Kod: `content/motion.js`.
- Sistemde "hareketi azalt" açıksa hiçbiri çalışmaz. Test: `test/motion-check.js`.

## Küçük pencerede izleme (1.7.0)

- Kelime kartı açıldığı yerde kalır: anlam, Türkçe satır ve 3 örnek cümle sonradan gelse de kart yukarı kaymaz. Cümleler kartın içinde kaydırılır.
- Küçük pencerede kart daralır, ▶ (videoyu sürdür) düğmesi üste taşınır. Video başka yolla oynatılırsa kart kapanır.
- Örnek cümlelerin ve geçtiği cümlenin yanındaki 🔊 cümleyi okur.
- Menüdeki "Kaydettiğim kelimeler" son 100 kelimeyi gösterir.
- Site yanıt vermezken de kelime yıldızlanabilir; hesaptaki değişiklik sıraya alınır, site açılınca gönderilir.
- Testler: `test/panel-jump-check.js`, `test/small-window-check.js`, `test/fixes-check.js`.

## Misafir olarak çalışma (1.6.1)

Altyazıda kelimeyi yıldızladıktan sonra aynı tarayıcıda
[Kelimelerim](https://ciftsatir.vercel.app/#yildizlar) sayfasını aç.
**Eklentideki misafir yıldızlarını getir** düğmesine bas ve kopyalamayı onayla.
Kelimeler, anlamları, örnek cümleler, varsa çevirileri ve kayıt tarihleri bu
tarayıcıya kopyalanır. İzlediğin videonun adresi ve başlığı gönderilmez.
Yeni kelimeler için işlemi tekrarlayabilirsin. Aynı kelime ikinci kez eklenmez.
Misafir verileri kendiliğinden hesaba taşınmaz. Paylaşılan bir cihazda tarayıcı
profiline erişen başkaları da bu listeyi görebilir.

## Ne yapar

| Alan | Davranış |
|---|---|
| YouTube | Video değiştiğinde önceki altyazılar temizlenir. Eklenti, açık videonun altyazı parçalarını veya oynatıcıdaki canlı satırı okur ve otomatik altyazı parçalarını cümleler halinde birleştirir. Shorts’ta devre dışıdır. Normal videoya dönünce kayıtlı ayar geçerli olur. |
| Netflix | Oynatıcının DOM'a çizdiği satırlar canlı yakalanır (gerçek track varsa ona bırakır) |
| Diğer HTML5 | `<track>` / TextTrack okuyucu; oynatıcı `.vtt`/`.srt` dosyasını ağdan çekiyorsa yakalanır; olmayan sitelerde sürükle-bırak |
| TR altyazı | Varsa doğrudan kullanılır; yoksa İngilizce satırlar ücretsiz çeviriyle üretilir |
| Kelime | Tıklayınca video durur, panel açılır; `▶ Videoyu sürdür` ile devam eder |
| 3 cümle | Anahtarsız ücretsiz kaynaklardan; aynı kelime tekrar açılınca yeni cümleler önceliklendirilir |
| Yıldız | Kelime, anlam, tür, örnekler, altyazı cümlesi ve tarih ortak kütüphaneye yazılır |
| Ayar menüsü (oynatıcıda) | Ana anahtar, EN/TR, boyut, konum (sürükleyerek de), gerçek kelime sayısı, site/kütüphane kısayolu, teşhis |

## Test

Tarayıcı gerektirmeyen betikler:

```powershell
cd CiftSatir

node test/parser-check.js          # SRT/VTT ayrıştırma, cue araması, kök bulma
node test/worker-check.js          # sağlayıcı zinciri, devre kesici, çökmüş API senaryosu
node test/load-order-check.js      # service worker import sırası ve bağımlılıkları
node test/lang-check.js            # İngilizce/Türkçe/yabancı dil ayrımı
node test/network-check.js         # canlı API'lerin durumu (ağ gerekir)
node test/bridge-check.js          # eklenti ↔ site köprüsü (21 kontrol)
node test/ui-check.js              # popup kimlikleri, mesaj türleri, manifest izinleri
node test/cue-translate-check.js   # İngilizce-only video için satır çevirisi mantığı
node test/adaptor-check.js         # YouTube + Netflix adaptörleri (simülasyon)
node test/players-check.js         # 8 oynatıcı altyapısı + kaynak değişimi (91 kontrol)
node test/popup-check.js           # popup durumları: takılan mesaj, retry, kalıcılık (13 kontrol)
node test/youtube-harvest-check.js # YouTube altyazı seçimi, zamanlama biçimleri ve video geçişleri
```

Gerçek tarayıcı testi (Edge gerekir):

```powershell
node test/live-check.js            # gerçek Edge + gerçek eklenti (18 canlı kontrol)
node test/lifecycle-check.js       # gerçek Edge: video/sayfa değişimi, kalıcılık (53 kontrol)
node test/live-youtube-dom.js      # YouTube oynatıcı simülasyonunda çift satır, sarma, hız ve Shorts
node test/live-netflix-dom.js      # Netflix origin'inde DOM altyazı yolu (7 kontrol)
```

`live-check.js` gerçek tarayıcıya eklentiyi yükler; service worker'ın başladığını,
içerik betiğinin enjekte olduğunu, gerçek bir cue'nun çizildiğini, popup'ın sekmeyle
konuşabildiğini, **eklenti kurulmadan önce açılmış sekmeye sonradan enjeksiyonu**,
**iframe içindeki oynatıcıyı**, **oynatıcının XHR ile çektiği `.vtt`'yi**
(uzantısız adresler dahil) ve ÇiftSatır kısayolunu doğrular.

`lifecycle-check.js` ise "bazen çalışıyor" şikâyetinin kaynağını hedefler. Her
senaryo gerçek bir Chromium'da, gerçek eklentiyle çalışır:

| Senaryo | Ne kanıtlanır |
| --- | --- |
| kısa oynatıcı (150 px) | satır sığmadığında gizlenmez, taşırılmaz |
| duraklatılmışken kaydırma | `position: fixed` katman videoyu takip eder |
| geç gelen `<track>` (3,5 sn sonra) | `addtrack`/`load` ile yakalanır |
| aynı `<video>`'da yeni track | eski cue temizlenir, yenisi gelir |
| yeni `<video>` öğesi | eski katman kaldırılır, tek katman kalır |
| altyazısız sayfa | uydurma satır yok, durum "cue yok" |
| tam ekran giriş/çıkış | katman fullscreen kapsayıcısına taşınır ve geri döner |
| duraklat / ileri sar / geri sar | satır her konumda doğru |
| sayfa yenileme | her şey sıfırdan geri gelir |
| kapat/aç, EN/TR anahtarları | katman ve satırlar gerçekten gizlenir |
| `video.src` (blob) değişimi | aynı öğede altyazı yeniden kurulur |
| çevrimdışı çeviri | EN çalışmaya devam eder, ağ dönünce TR gelir |
| tekrar enjeksiyon | tek katman kalır |
| tanılama | `stage`, `platform`, `cueCount`, `layer` raporlanır |

`live-youtube-dom.js` ve `live-netflix-dom.js`, gerçek platform alan adında
(`https://www.youtube.com`, `https://www.netflix.com`) **kontrollü bir HTML**
servis eder. Amaç, platform adaptörünün gerçekten bağlı olduğu DOM yolunu
doğrulamak: `textTracks` boşken `.ytp-caption-segment` / `.player-timedtext`
okunuyor mu, aynı `<video>` üzerinde başka videoya geçince eski satır siliniyor
mu, altyazı kapanınca satır temizleniyor mu. **Gerçek YouTube/Netflix hesabı ve
DRM'li içerik bu testlerde yoktur**; o adım elle yapılmalıdır.

Opera GX yerine Edge kullanır (aynı Chromium motoru). Önce bu klasörde
`npm install` çalıştır. Edge başka bir yerdeyse yolunu `EDGE_PATH` ortam
değişkeniyle ver.

Site tarafı:

```powershell
cd ../CiftSatir-Site
node --test test/site.test.mjs
```

`test/test-page.html` elle deneme içindir: `<track>` yolu, dosya sürükleme ve
`fetch()` ile VTT çekme. Videoda kısayollar:
- **`[`** / **`]`** — iki satırı 0,10 sn erkene alır veya geciktirir
- **`{`** / **`}`** — iki satırı 0,50 sn erkene alır veya geciktirir
- **`\`** — zaman kaydırmasını sıfırlar
- **`A`** / **`D`** (veya `Shift+←` / `Shift+→`) — önceki / sonraki altyazı cümlesine atlar
- **`R`** — mevcut cümleyi baştan tekrarlar
- **`B`** — Türkçe bulanıklaştırma modunu (Blur Mode) açar/kapatır
- **`P`** — cümle sonunda duraklatmayı açar/kapatır
- **`V`** — altyazı dökümünü açar/kapatır
- **`Shift + Tık`** — 2–4 kelimelik deyim/öbek (phrasal verb) seçip kelime panelinde açar
- **`Escape`** — kelime panelini kapatır

Tüm testleri tek komutla çalıştırmak için: `npm test` (gerçek tarayıcı yaşam döngüsü için `npm run test:live`).

> **Önemli:** Bu depodaki otomatik testler mantığı ve mesajlaşmayı doğrular.
> Gerçek YouTube/Netflix hesabında uçtan uca deneme bu ortamda yapılamadı;
> aşağıdaki "Bilinen sınırlamalar" bölümü bu yüzden açık bırakıldı.

## Mimari

İki kısıt yapıyı belirliyor:

1. Content script'in `localStorage`/IndexedDB'si **sayfanın** origin'ine aittir,
   eklentinin değil → kalıcı veri orada tutulamaz.
2. Content script'in `fetch`'i sayfanın CORS'una tabidir → üçüncü parti API'ler
   güvenilir şekilde çağrılamaz.

Bu yüzden **tüm ağ istekleri ve tüm kalıcı depolama service worker'da**; content
script sadece arayüz, altyazı zamanlaması ve mesajlaşma yapar.

```
manifest.json
background/service-worker.js   Mesaj yönlendirici; ağ + kalıcı depolama
content/
  content.js          Video yaşam döngüsü, ayarlar, tıklama, otomatik TR çeviri
  overlay.js          Çift satır overlay + konum/boyut + tam ekran
  words.js            İngilizce satırı tıklanabilir kelime <span>'lerine böler
  panel.js            Kelime paneli: anlam, IPA, US/UK ses, 3 cümle, yıldız
  capture-bridge.js   MAIN world → ISOLATED world köprüsü
  site-bridge.js      Öğrenme sitesiyle ortak kütüphane köprüsü
adaptors/
  registry.js         Adaptör arayüzü; `live` adaptörleri de kabul eder
  generic-track.js    <video> + <track>/TextTrack okuma
  embedded-track.js   DPlayer/ArtPlayer: kind="metadata" taşıyan gerçek cue listesi
  dom-caption.js      Son çare: oynatıcının kendi DOM katmanındaki güncel satır
  youtube.js          YouTube: track seçimi, karaoke temizliği, cuechange + DOM satırı,
                      otomatik altyazıyı cümle cümle birleştirme
  netflix.js          Netflix: DOM'dan canlı satır yakalama
  manual-file.js      Sürükle-bırak .srt/.vtt
  network-capture.js  MAIN world: fetch/XHR/blob yakalama, erken istek replays
shared/
  stemmer.js          Kelime → kök adayları
  sentence-builder.js Otomatik altyazı parçalarını cümleye birleştirme
  parsers.js          SRT / VTT / YouTube json3 / srv3 ayrıştırıcı
  cue-model.js        Cue modeli + CueStore (ikili arama)
  cue-translate.js    Otomatik TR satırı: hangi satır, hangi zamanlama
  cache.js            Bellek LRU + IndexedDB
  library.js          Ortak kütüphane (şema, birleştirme, tombstone)
  starred.js          Eski yıldız deposundan tek seferlik taşıma
  lang-detect.js      Dil tespiti (İngilizce / Türkçe / yabancı)
  messaging.js        Tipli mesaj yardımcıları
  providers/          google, mymemory, free-ai, tatoeba, wiktionary, claude
ui/popup.*            Tek ekran kontrol paneli
test/                 Tarayıcısız testler, gerçek oynatıcı testleri, örnek altyazılar
test/vendor/          Video.js, Plyr, DPlayer, ArtPlayer, hls.js + örnek medya
test/players/         Oynatıcı başına bir test sayfası (native … custom-canvas)
```

### Yeni site eklemek

`adaptors/` altına bir dosya ekle ve `DS.adaptorRegistry.register(...)` ile kaydet:

```js
{
  id: 'site-adi',
  priority: 60,                              // yüksek olan önce denenir
  matches(video, ctx) { return /site\.com/.test(location.hostname); },
  async attach(video, ctx) {
    ctx.emit('cues', { kind: 'en', cues: [...] });   // 'en' veya 'tr'
    return { en: {...}, tr: {...}, detach() {} };
  }
}
```

Cue'ları `attach` döndükten sonra da `ctx.emit` ile itebilirsin. Hiç cue yoksa
`return { live: true, detach }` ile "sonra göndereceğim" diyebilirsin (Netflix
böyle çalışır); registry canlı adaptörü kabul eder. Yeni dosyayı `manifest.json`
içindeki `content_scripts[0].js` listesine eklemeyi unutma.

### Altyazı oturumu (v1.4.0)

Adaptör bağlama artık bir "oturum" kavramına dayanır. `content/content.js` her
denemede bir **kaynak anahtarı** üretir:

```
currentSrc/src + her text track'in (kind, dil, etiket, cue sayısı, ilk satır)
```

- Anahtar değişmediyse deneme hiçbir şey yapmaz. Bu yüzden `timeupdate`, DOM
  gözlemcisi ve medya olayları aynı kaynağı defalarca yeniden bağlamaz.
- Anahtar değiştiyse (YouTube'da başka videoya geçmek, aynı `<video>`'ya yeni
  `<track>`, HLS kalite değişimi) eski adaptör `detach()` edilir, iki kanal
  `store.clear()` ile boşaltılır ve yeni kaynak sıfırdan okunur. Eski satırın
  ekranda kalması bu yüzden imkansız.
- Geç gelen altyazılar için `textTracks.addtrack` / `track.load` dinlenir; bu
  olaylar retry bütçesini de sıfırlar. Yani 10 saniye sonra gelen track de
  yakalanır. Ek olarak sınırlı bir zamanlayıcı zinciri (0,4 → 8 sn) vardır.
- Canlı adaptörlerde (YouTube DOM, Netflix) cue `attach` anında yoktur; bu
  yüzden onlar için retry zinciri çalışmaz, adaptör kendi satırını bekler.

### Çoklu oynatıcı desteği (v1.5.0)

Film/dizi siteleri tek bir oynatıcı kullanmaz. Aynı eklenti dört ayrı veri yolunu
birlikte kullanır; her yol bağımsızdır ve biri bozulduğunda diğerleri çalışmaya
devam eder:

1. **Standart `<video>` / `textTracks`** — `generic-track.js`. Dil `srclang` /
   etiketten, o yoksa cue metninden okunur. Oynatıcının kendi katmanı
   `track.mode = 'hidden'` ile kapatılır.
2. **Oynatıcının kendi track listesi** — Video.js `<track>` elementini kaldırıp
   cue'ları kendi `textTracks()` listesinde tutar. Bu liste sayfa dünyasındadır ve
   içerik betiğinden görünmez; bu yüzden Video.js altyazısı **ağ yakalamasıyla**
   alınır (`network-capture.js`).
3. **`kind="metadata"` track'i** — DPlayer ve ArtPlayer altyazı `<track>`'ini
   `metadata` olarak ekler, tarayıcıya ayrıştırtır ve kendi katmanına çizer.
   `embedded-track.js` bu cue listesini okur; normal `subtitles` track'i varsa
   asla devreye girmez.
4. **Yalnızca DOM'a çizilen satır** — JW Player benzeri oynatıcılar metni bir
   API/WebSocket'ten alıp `.jw-text-track-display`, `.vjs-text-track-display`,
   `.plyr__captions`, `.dplayer-subtitle`, `.art-subtitle`,
   `.shaka-text-container` gibi kutulara yazar. `dom-caption.js` en düşük
   öncelikte bu kutudan **yalnızca ekrandaki satırı** okur. Ağdan tam dosya
   geldiğinde kendini durdurur ve yerini bırakır; canlı satır tam bir track'in
   üzerine yazamaz.

Ağ katmanı (`network-capture.js`) üç somut sorunu çözecek şekilde genişletildi:

- **Erken istek**: betik `document_start`'ta çalışır, dinleyici ise
  `document_idle`'da kurulur. Oynatıcı altyazıyı sayfa ayrıştırılırken
  indiriyorsa (DPlayer, ArtPlayer, JW Player) yanıt dinleyiciden önce gelirdi.
  Yakalanan gövdeler tamponlanır; köprü hazır olduğunda ve her kaynak
  değişiminde `dualsub-capture-ready` / `dualsub-capture-replay` ile yeniden
  gönderilir.
- **Uzantısız / `application/octet-stream` altyazı**: eski kod yalnızca dosya
  uzantısına veya altyazı MIME'ına bakıyordu; `/sub?id=42` gibi bir URL ve
  `octet-stream` yanıtı sessizce atlanıyordu. Artık metin benzeri gövdeler
  (video/ses/görüntü hariç) `-->` / `WEBVTT` için koklanır.
- **Bölüm değişimi**: her yakalanan yük, o anda oynayan medyanın URL'siyle
  etiketlenir. Kaynak değişiminde eski bölümün dosyası yeni oturuma karışmaz;
  yeni dosya eski dosyadan farklı URL/first-line taşıyorsa İngilizce kanalı
  devralır. Aynı dosyanın yeniden indirilmesi yinelenen cue üretmez.

Çift satır görünürken oynatıcının kendi altyazı kutusu
`html.dualsub-own-captions` sınıfıyla gizlenir (Video.js, Plyr, DPlayer,
ArtPlayer, JW Player). Gizleme yalnızca bizim satırımız gerçekten ekrandayken
uygulanır: yakalama başarısız olursa oynatıcının kendi altyazısı görünür kalır.

### Tanılama

`content.js` içinde `state.diag` tek bir küçük kayıt tutar: `stage` (`idle`,
`video`, `waiting-subtitle`, `source-attached`, `active`, `unsupported`, `error`),
`platform`, `adaptor`, `cueCount`, `translated`, `error`, `errorStage`. Popup
bunu "platform · aşama · kaynak · cue · TR durumu" satırı olarak gösterir; aynı
bilgi `get-state` ve `diagnose` yanıtlarındadır. Konsola yalnızca
`?dualsub-debug=1` ile açıkken ve her aşama için **bir kez** yazılır.

## Çeviri katmanı

Anahtar gerekmez.

| İş | Sıra |
|---|---|
| Türkçe anlam | Google gtx → MyMemory → ücretsiz AI |
| 3 örnek cümle | Tatoeba (insan çevirisi) → ücretsiz AI ve Google çevirili Tatoeba → daha önce gösterilenler |
| Altyazı satırı (TR track yoksa) | Google gtx → MyMemory |
| İngilizce sözlük | Wiktionary + Free Dictionary API (paralel) |
| US/UK telaffuz | Tarayıcının `speechSynthesis` sesi |

- **Devre kesici:** Üst üste 3 kez hata veren sağlayıcı 5 dakika atlanır; çökmüş
  bir API her kelimede 2,5 sn bekletmez.
- **Önbellek:** Anlamlar ve cümleler IndexedDB'de tutulur; aynı kelime ikinci kez
  açıldığında ağa çıkılmaz.
- **Tekrar önleme:** 3 cümle için daha önce gösterilenler kaydedilir, yeni istekte
  önce görülmemiş cümleler seçilir. Yeterli yeni cümle yoksa arayüz bunu söyler,
  sessizce aynı cümleleri "yeni" diye göstermez.
- **Claude (isteğe bağlı):** Anahtar girilirse yalnızca cümle üretiminde yedek
  olarak kullanılır. Anahtar `chrome.storage.local`'da tutulur ve yalnızca
  service worker okur. Zorunlu değildir.

⚠️ Bir tarayıcı eklentisinde saklanan API anahtarını, o tarayıcı profiline erişen
herkes okuyabilir. Kişisel kullanım için kabul edilebilir; dağıtım için değil.

## Hesap ve kelime eşitleme

ÇiftSatır hesabına eklentinin kurulu olduğu tarayıcı profilinde giriş yap. Eklenti hesap adını ve bekleyen değişiklikleri gösterir. Site açıkken yıldızlar Kelimelerim bölümüne kaydedilir. Kapalıyken yapılan değişiklikler aynı hesapla site tekrar açıldığında gönderilir.

Misafir kelimeleri bu tarayıcıda kalır. Eski kelimeleri aktar düğmesi onay verdiğin hesaba bir kopya ekler. Eklenti, yıldızladığın kelimeyi, anlamını ve örnek cümleyi gönderir. Video adresi ve başlığı gönderilmez.

## İzinler

`manifest.json` yalnızca gerçekten çağrılan adreslere erişim ister:

```
activeTab, scripting, storage
ciftsatir.vercel.app, translate.googleapis.com, api.mymemory.translated.net, text.pollinations.ai,
tatoeba.org, api.tatoeba.org, api.dictionaryapi.dev, *.wiktionary.org, api.anthropic.com,
```

`scripting` yalnızca, eklenti yüklenmeden önce açılmış bir sekmeye içerik betiğini
sonradan enjekte etmek için kullanılır (oynatıcıdaki menü bağlantı kuramazsa otomatik dener).

`<all_urls>` yalnızca content script'in hangi sayfalarda çalışacağını belirtir;
ağ izni değildir. `tabs` izni istenmez.

## Bilinen sınırlamalar

- **Netflix:** Altyazı DOM'a çizildiği için yalnızca **izlenmiş** satırlar
  yakalanır. Geriye sarıp daha önce hiç görülmemiş bir sahneye gidilirse o
  satırlar boş kalır. Bitmap (resim) altyazılar okunamaz. Netflix'te dil olarak
  Türkçe seçiliyse yakalanan satır Türkçedir; tıklanacak İngilizce satır olmaz.
- **YouTube** — İnsanların hazırladığı altyazılarda satır zamanları, otomatik
  altyazılarda varsa kelime zamanları kullanılır. ÇiftSatır iki satırı video
  saatine göre birlikte gösterir. YouTube yalnızca ekrandaki metni veriyorsa
  eklenti o anki parçaları birleştirir. Bu durumda kısa bir gecikme olabilir.
  Sarma sırasında eski satır temizlenir ve yeni metin beklenir.
  Görüntüye gömülü altyazılar okunamaz. Ayrı bir `.srt` dosyası yüklenebilir.
- **Doğrulama:** YouTube'un altyazı isteği bu test ortamında (headless, bot koruması)
  boş döndüğü için **gerçek YouTube altyazısıyla uçtan uca deneme yapılamadı**. DOM
  yakalayıcısı simülasyonla; enjeksiyon, iframe ve ağ yakalama gerçek tarayıcıda
  doğrulandı. Kendi tarayıcında bir videoda CC'yi açıp bir kez bakman gerekir.
- **Kaçak siteler:** Oynatıcı altyazıyı `.vtt`/`.srt` olarak ağdan çekiyorsa yakalanır
  (XHR, fetch ve blob yolları). Oynatıcı altyazıyı resim olarak çiziyorsa veya şifreli
  bir API'den alıyorsa okunamaz; `.srt`/`.vtt` sürükle-bırak her zaman çalışır.
- **Free Dictionary API** zaman zaman 530 / zaman aşımı veriyor (25 Ekim 2026
  kontrolünde 200 döndü). IPA boş kalırsa Wiktionary ve devre kesici devreye girer;
  diğer özellikler etkilenmez.
- **3 cümle:** AI cümleleri dil bilgisi açısından kontrol edilmez; kaynak
  doğrulanamıyorsa arayüz `partial` uyarısı gösterir, gizlemez.
- **Telaffuz:** İşletim sisteminde US/UK sesi yoksa tarayıcı aynı sesi kullanabilir;
  sesin gerçekten aksanlı olması işletim sistemine bağlıdır.
- Kelimelerim aynı tarayıcı profilindeki eklentiden yıldızlı kelimeleri okur.
- Eklenti yeni yüklendiyse açık sekmelerde içerik betiği yoktur, bu yüzden oynatıcıda
  logo da görünmez. Sekmeyi bir kez yenile.

## Durum

Tamamlanan: ayrıştırıcılar, cue modeli, çift satır overlay, kelime tıklama + panel,
3 cümle + tekrar önleme, US/UK telaffuz, yıldızlama, ortak kütüphane + köprü,
yeni popup, YouTube (track + DOM) ve Netflix adaptörleri, İngilizce-only video için
otomatik TR satırı, izin daraltması, eksik içerik betiğini kendine enjekte eden
popup ve yerel ÇiftSatır bağlantısı.

Kararlılık turu (v1.4.0): altyazı oturumu kaynak anahtarına bağlandı (aynı `<video>`
yeni video/track aldığında eski cue'lar ve adaptör temizleniyor), geç gelen track'ler
`addtrack`/`load` ile yakalanıyor, tam ekran/pencere/kaydırma konumu düzeltildi,
küçük oynatıcılarda katman gizlenmiyor, EN/TR satır anahtarları gerçekten çalışıyor,
çeviri hatası EN satırını durdurmuyor ve popup'ta aşama/platform/kaynak göstergesi var.

Cümle modu (v1.5.1): YouTube otomatik altyazısı artık kelime kelime değil,
cümle tamamlanınca tek parça gösteriliyor. Aynı birleştirme otomatik TextTrack
cue'larına ve YouTube'un `json3` / `srv3` timedtext yanıtlarına da uygulanıyor.
"Yalnızca Türkçe" şikâyeti için ikinci dil toplayıcısı güçlendirildi: oynatıcının
canlı `getPlayerResponse()` listesi okunuyor, İngilizce parça VTT boş dönerse
`json3`, o da olmazsa `srv3` ile isteniyor ve oynatıcının kendi `timedtext`
isteği de ağ katmanından yakalanıyor.

Yol haritası iyileştirmeleri (v1.6.0): `site-bridge.js` origin doğrulaması ile
güvenlik sıkılaştırması, `network-capture.js` YouTube SPA `getPlayerResponse()`
önceliği ve Blob/HTML bellek koruması, `library.js` kök/lemma eşleştirme ve
yazma kilidi, `dom-caption.js` yabancı dil elemesi, `manual-file.js` Windows-1254
Türkçe SRT desteği, `parsers.js` TTML/DFXP ve ASS/SSA ayrıştırıcıları,
`service-worker.js` ayrı `cues` deposu + paralel satır çevirisi + TTL negatif
önbellek + `AbortController` timeout iptali. Yeni öğrenme özellikleri: `Shift+Tık`
öbek/deyim seçimi, `A`/`R`/`D` shadowing cümle gezintisi, `B` Türkçe bulanık
modu, yıldızlı kelime alt çizgisi ve popup üzerinden Anki (`.tsv`) / JSON dışa
aktarma.

YouTube akıcılık ve çeviri iyileştirmeleri: çakışan ASR zaman aralıklarının
kırpılması (`cue-model.js`, `sentence-builder.js`), 2 satırlı kayan YouTube
VTT/DOM altyazılarında çakışma ve anlık tekrar temizliği (`stripOverlap`,
`cleanRollingVTT`, `json3` `tOffsetMs` kelime zamanlaması), noktalama içermeyen
konuşmalarda daha hızlı ve dengeli yayınlama (`youtube.js`), YouTube video
açılışında ve SPA geçişlerinde anında altyazı yakalama (`network-capture.js`),
eşzamanlı 6 satır önceden çeviri ve takılan/atlanan Türkçe satırların giderilmesi
(`content.js`, `cue-translate.js`).

Sırada: gerçek YouTube sayfasında CC açıkken elle doğrulama; kullanıcının
bildireceği ek hataların giderilmesi; istenirse bulut senkronizasyonu.

## hdfilmcehennemi hakkında

Araştırma sonucu (2026-10): site altyazıyı videoya gömmüyor. Oynatıcı **JW Player 8**,
altyazılar `tracks: [...]` içinde ayrı `.vtt` dosyaları (İngilizce + Türkçe dahil), ve bu
dosyalar `access-control-allow-origin: *` ile servis ediliyor. Yani okunabilirler.

Ancak iki engel var:

- Oynatıcı **cross-origin bir iframe** içinde (`.nl`/`.la` → `.mobi`) → `all_frames: true` şart
- JW Player `<track>` elementi **kullanmıyor**; VTT'yi XHR ile çekip kendi katmanına
  çiziyor → `video.textTracks` boş, ağ katmanından yakalamak gerekiyor

Bu iki engel artık kapatıldı: manifest'te `all_frames: true` + `match_about_blank: true`,
ve `adaptors/network-capture.js` sayfanın kendi `fetch`/`XHR`/`blob:` çağrılarını
MAIN world'de sarıp `.vtt`/`.srt` gövdesini yakalıyor. Bu yol gerçek tarayıcıda,
oynatıcının XHR ile `.vtt` çektiği bir test sayfasında doğrulandı. Yine de her
oynatıcı farklıdır: altyazıyı gizli bir API'den alıp çözüyorsa yakalanamaz; o
durumda `.srt`/`.vtt` dosyasını videonun üzerine sürüklemek tüm özellikleri açar.
