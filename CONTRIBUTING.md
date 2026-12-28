# Katkı rehberi

ÇiftSatır'a katkı yapmak istemen harika. Küçük düzeltmeler de değerli: bir yazım hatası, yanlış bir çeviri davranışı ya da çalışmayan bir site.

## Neler yapabilirsin

- Çift altyazının çalışmadığı bir siteyi bildirmek veya o site için adaptör yazmak
- Hata düzeltmek
- Testleri macOS ve Linux'ta çalışır hâle getirmek
- Belgeyi düzeltmek veya İngilizce belge yazmak

Açık işler [issue listesinde](https://github.com/noPyp/CiftSatir/issues). Büyük bir değişiklik düşünüyorsan önce issue açıp konuşalım.

## Başlangıç

1. Depoyu çatalla (**Fork**) ve çatalını bilgisayarına indir.
2. `chrome://extensions` veya `edge://extensions` sayfasında **Geliştirici modu**'nu aç.
3. **Paketlenmemiş öğe yükle** ile `CiftSatir` klasörünü seç.

Derleme adımı yok. Kodu değiştirince uzantılar sayfasında **Yenile**'ye bas, video sayfasını da yenile.

## Testler

`CiftSatir` klasöründe, güncel bir Node.js ile:

```
npm install
npm run test:unit
npm test
```

`test:unit` tarayıcı gerektirmez. `npm test` tarayıcı testlerini de çalıştırır; bunlar Windows'ta Microsoft Edge ile yazıldı. Edge başka bir yerdeyse yolunu `EDGE_PATH` ortam değişkeniyle ver.

Dosya yapısı ve yeni site ekleme: [teknik belge](CiftSatir/README.md#yeni-site-eklemek).

## Pull request

- Kendi çatalında yeni bir dal aç.
- Bir pull request tek bir işi yapsın.
- Neyi neden değiştirdiğini yaz. Görünen bir değişiklikse ekran görüntüsü ekle.
- Göndermeden önce ilgili testleri çalıştır.
- API anahtarı, şifre veya kişisel bilgi ekleme.

Türkçe veya İngilizce yazabilirsin.
