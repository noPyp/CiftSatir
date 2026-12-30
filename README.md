<p align="right"><a href="README.en.md">English</a></p>

<h1 align="center">ÇiftSatır</h1>

<p align="center">İzlediğin videoda İngilizce altyazı üstte, Türkçesi altta.<br>Bilmediğin kelimeye tıkla: video durur, anlamı ve örnek cümleleri açılır.</p>

<p align="center"><a href="#kurulum">Eklentiyi kur</a> · <a href="https://ciftsatir.vercel.app">Siteyi aç</a> · <a href="https://github.com/noPyp/CiftSatir/issues">Hata bildir</a></p>

<p align="center">
<a href="https://github.com/noPyp/CiftSatir/stargazers"><img src="https://img.shields.io/github/stars/noPyp/CiftSatir?label=y%C4%B1ld%C4%B1z&style=for-the-badge&labelColor=14130f&color=ffd952" alt="GitHub yıldız sayısı"></a>
<a href="https://github.com/noPyp/CiftSatir/releases"><img src="https://img.shields.io/github/downloads/noPyp/CiftSatir/total?label=%C4%B0ND%C4%B0RME&style=for-the-badge&labelColor=14130f&color=ffd952" alt="Eklentinin indirilme sayısı"></a>
<a href="https://ciftsatir.vercel.app"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fciftsatir.vercel.app%2Fapi%2Fsayilar&label=%C3%9CYE&style=for-the-badge&labelColor=14130f&color=ffd952" alt="Sitedeki üye sayısı"></a>
<a href="https://github.com/noPyp/CiftSatir/releases/latest"><img src="https://img.shields.io/github/v/release/noPyp/CiftSatir?label=s%C3%BCr%C3%BCm&style=for-the-badge&labelColor=14130f&color=ffd952" alt="Son sürüm"></a>
<a href="#açık-kaynak"><img src="https://img.shields.io/badge/KAYNAK_KODU-A%C3%87IK-ffd952?style=for-the-badge&labelColor=14130f" alt="Kaynak kodu açık"></a>
</p>

<p align="center"><img src="tanitim/demo.webp" width="100%" alt="Film oynarken altyazıdaki brings kelimesine tıklanıyor, video duruyor, kelime kartı açılıyor ve kelime yıldızlanıyor"></p>

ÇiftSatır ücretsizdir, eklentinin [kaynak kodu açıktır](#açık-kaynak). Üç parçadan oluşur:

| | Ne işe yarar |
| --- | --- |
| **[Tarayıcı eklentisi](#eklenti)** | YouTube, Netflix ve HTML5 videolarda çift altyazı gösterir |
| **[Site](#site)** | 1000 İngilizce klasik, günlük kelime dersi, dinleme ve gramer |
| **[Android uygulaması](#android-uygulaması)** | Kitaplar ve dersler telefonda, internetsiz de çalışır |

Eklentide yıldızladığın kelime, sitedeki **Kelimelerim** listene ve derslerine eklenebilir.

## Eklenti

### YouTube'da çift altyazı

<img src="tanitim/youtube.webp" width="100%" alt="YouTube'da bir MrBeast videosu; üzerinde İngilizce ve Türkçe altyazı alt alta">

YouTube'da altyazılı bir video aç. İngilizce satır üstte, Türkçesi altında görünür.

### Kelimeye tıkla, anlamını gör

<img src="tanitim/kelime-karti.webp" width="100%" alt="Tam ekran YouTube videosunun üzerinde hold kelimesinin kartı: okunuşu, Türkçesi, geçtiği cümle ve örnek cümleler">

Kartta kelimenin Türkçesi, türü, okunuşu, o an geçtiği cümle ve çevirili 3 örnek cümle bulunur. **US** ve **UK** düğmeleri kelimeyi okur, **☆** kelimeyi kaydeder, **Videoyu sürdür** kaldığın yerden devam ettirir.

### Ayarlar bir tık uzakta

<img src="tanitim/ayar-penceresi.webp" width="100%" alt="Arkada film açıkken ÇiftSatır ayar menüsü: İngilizce ve Türkçe satır anahtarları, yazı boyutu, konum ve renkler">

- İngilizce ve Türkçe satırı ayrı ayrı açıp kapatabilirsin.
- Türkçeyi bulanıklaştırıp önce kendin tahmin edebilirsin.
- Yazı boyutunu ve renklerini değiştirebilirsin.
- Altyazıyı videoda tutup istediğin yere sürükleyebilirsin; yeri kaydedilir.
- Ayarlar videonun üstündeki ÇiftSatır logosundan açılır. Tarayıcıdaki eklenti simgesi siteyi açar.

### Nerede çalışır

| | |
| --- | --- |
| **YouTube** | Hazır ve otomatik altyazılı videolar. Shorts'ta kapalıdır. |
| **Netflix** | Ekrana gelen altyazı satırları |
| **Diğer siteler** | Altyazısı ayrı dosya olarak gelen HTML5 oynatıcılar |
| **Kendi altyazın** | `.srt` veya `.vtt` dosyasını videonun üzerine sürükle |

Videoda Türkçe altyazı yoksa İngilizce satırlar otomatik çevrilir.

### Klavye kısayolları

| Tuş | Ne yapar |
| --- | --- |
| `A` / `D` | Önceki / sonraki cümle |
| `R` | Cümleyi baştan oynat |
| `B` | Türkçe satırı bulanıklaştır |
| `[` / `]` | Altyazıyı 0,1 saniye erkene al / geciktir |
| `\` | Zaman ayarını sıfırla |
| `Shift` + tık | 2–4 kelimelik kalıp seç |
| `Esc` | Kelime kartını kapat |

## Kurulum

Chrome, Edge, Opera ve Opera GX'te çalışır.

1. **[Eklentiyi indir](https://github.com/noPyp/CiftSatir/releases/latest/download/CiftSatir-eklenti.zip)** ve ZIP dosyasını klasöre çıkar.
2. Tarayıcında uzantılar sayfasını aç: `chrome://extensions`, `edge://extensions` veya `opera://extensions`.
3. **Geliştirici modu**'nu aç.
4. **Paketlenmemiş öğe yükle**'ye bas ve içinde `manifest.json` olan `CiftSatir` klasörünü seç.
5. Altyazılı bir video aç. Video önceden açıksa sayfayı yenile.

Güncellemek için yeni ZIP'i indir, dosyaları aynı klasörün üzerine çıkar ve uzantılar sayfasında **Yenile**'ye bas.

## Site

**[ciftsatir.vercel.app](https://ciftsatir.vercel.app)** · Kayıt olmadan kullanabilirsin.

<img src="tanitim/site-kitaplik.webp" width="100%" alt="ÇiftSatır kitaplığı: klasik kitap kapaklarından oluşan vitrin, arama, tür ve seviye süzgeçleri">

**Kitaplık.** 1000 İngilizce klasik. Türe ve seviyeye göre süz veya kendi EPUB kitabını ekle.

<img src="tanitim/site-okuma.webp" width="100%" alt="A Study in Scarlet okunurken wonder kelimesinin anlamları ve örnek cümleleri açık">

**Okuma.** Kitapta bir kelimeye dokun; bütün anlamlarını, geçtiği cümleyi ve örneklerini gör.

<table>
<tr>
<td width="50%"><img src="tanitim/site-sahneler.webp" alt="Ana sayfada kitaptan alınmış bir cümle ve Türkçesi"></td>
<td width="50%"><img src="tanitim/site-dersler.webp" alt="Günün kelimeleri dersi, günlük seri ve ilerleme"></td>
</tr>
<tr>
<td><b>Sahneler.</b> Klasiklerden tek cümlelik sahneler</td>
<td><b>Dersler.</b> Günün kelimeleri, dinleme, eşleştirme, gramer ve seviye testi</td>
</tr>
</table>

## Android uygulaması

<img src="tanitim/android.webp" width="100%" alt="ÇiftSatır Android uygulamasından dört ekran: ana sayfa, kitaplık, kelime anlamı ve günün kelimeleri">

20 kitap uygulamanın içinde gelir, diğerleri açtığında iner ve internetsiz okunur. Uygulama henüz genel indirmeye açık değildir.

## Gizlilik

- Hesap açmadan kullanabilirsin. Misafirken kaydettiğin kelimeler kendi tarayıcında kalır.
- Hesaba geçersen yıldızladığın kelime, anlamı ve örnek cümlesi kaydedilir. İzlediğin videonun adresi ve başlığı gönderilmez.
- Çeviri ve örnek cümle için kelime veya altyazı satırı Google Çeviri, MyMemory, Tatoeba, Wiktionary ve Pollinations gibi servislere gönderilir.

Ayrıntılar: [Gizlilik sayfası](https://ciftsatir.vercel.app/gizlilik)

## Bilinen sınırlar

- Görüntüye gömülü veya resim olarak gelen altyazılar okunamaz.
- Netflix'te yalnızca ekrana gelmiş satırlar okunur, altyazı dili İngilizce olmalıdır.
- Çeviri ve örnek cümleler ücretsiz servislerden gelir. Servis yoğunken örnekler eksik kalabilir, çevirilerde hata olabilir.

## Açık kaynak

Eklentinin bütün kodu bu depoda, [CiftSatir](CiftSatir) klasöründe. İnceleyebilir, [hata bildirebilir](https://github.com/noPyp/CiftSatir/issues) veya düzeltmeni pull request olarak gönderebilirsin. Nasıl başlayacağın [katkı rehberinde](CONTRIBUTING.md) yazıyor.

Proje işine yaradıysa sağ üstteki **☆ Star** düğmesine basman başkalarının da bulmasına yardım eder.

Eklenti derleme gerektirmeyen JavaScript ile yazıldı (Manifest V3). Dosya yapısı, testler ve yeni site ekleme: [teknik belge](CiftSatir/README.md).

---

<sub>YouTube görüntülerindeki video: <a href="https://www.youtube.com/watch?v=0e3GPea1Tyg">$456,000 Squid Game In Real Life!</a>, © MrBeast. Altyazı satırları videonun kendi altyazısındandır. ÇiftSatır'ın MrBeast veya YouTube ile bağlantısı yoktur.</sub>

<sub>Diğer görüntülerdeki film: <a href="https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm">Sintel</a>, © Blender Foundation, <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. Görüntüler film oynarken eklentiyle alındı.</sub>
