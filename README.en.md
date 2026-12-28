<p align="right"><a href="README.md">Türkçe</a></p>

<h1 align="center">ÇiftSatır</h1>

<p align="center">English subtitles on top, Turkish below, on the video you are watching.<br>Click a word you don't know: the video pauses and its meaning and example sentences open.</p>

<p align="center"><a href="#installation">Install the extension</a> · <a href="https://ciftsatir.vercel.app">Open the site</a> · <a href="https://github.com/noPyp/CiftSatir/issues">Report a bug</a></p>

<p align="center">
<a href="https://github.com/noPyp/CiftSatir/stargazers"><img src="https://img.shields.io/github/stars/noPyp/CiftSatir?label=stars&style=for-the-badge&labelColor=14130f&color=ffd952" alt="Number of GitHub stars"></a>
<a href="https://github.com/noPyp/CiftSatir/releases"><img src="https://img.shields.io/github/downloads/noPyp/CiftSatir/total?label=downloads&style=for-the-badge&labelColor=14130f&color=ffd952" alt="Number of extension downloads"></a>
<a href="https://ciftsatir.vercel.app"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fciftsatir.vercel.app%2Fapi%2Fsayilar&label=members&style=for-the-badge&labelColor=14130f&color=ffd952" alt="Number of members on the site"></a>
<a href="https://github.com/noPyp/CiftSatir/releases/latest"><img src="https://img.shields.io/github/v/release/noPyp/CiftSatir?label=version&style=for-the-badge&labelColor=14130f&color=ffd952" alt="Latest version"></a>
<a href="#open-source"><img src="https://img.shields.io/badge/SOURCE_CODE-OPEN-ffd952?style=for-the-badge&labelColor=14130f" alt="Open source code"></a>
</p>

<p align="center"><img src="tanitim/demo.webp" width="100%" alt="While a film plays, the word brings is clicked in the subtitle, the video pauses, the word card opens and the word is starred"></p>

ÇiftSatır ("double line") is for Turkish speakers who are learning English. It is free, and the extension's [source code is open](#open-source). It has three parts:

| | What it does |
| --- | --- |
| **[Browser extension](#extension)** | Shows double subtitles on YouTube, Netflix and HTML5 videos |
| **[Site](#site)** | 1000 English classics, a daily word lesson, listening and grammar |
| **[Android app](#android-app)** | Books and lessons on your phone, also offline |

A word you star in the extension can be added to your **Kelimelerim** (My words) list and your lessons on the site.

The extension, the site and the app are in Turkish. This page gives the Turkish button names, with a translation.

## Extension

### Double subtitles on YouTube

<img src="tanitim/youtube.webp" width="100%" alt="A MrBeast video on YouTube with English and Turkish subtitles, one above the other">

Open a YouTube video that has subtitles. The English line appears on top, with the Turkish one below it.

### Click a word to see what it means

<img src="tanitim/kelime-karti.webp" width="100%" alt="The card for the word hold over a full-screen YouTube video: its pronunciation, its Turkish meaning, the sentence it is in and example sentences">

The card shows the word's Turkish meaning, its part of speech, its pronunciation, the sentence it was just used in, and example sentences with translations. The **US** and **UK** buttons say the word, **☆** saves it, and **Videoyu sürdür** (Resume video) continues from where you left off.

### Settings are one click away

<img src="tanitim/ayar-penceresi.webp" width="100%" alt="The ÇiftSatır settings window with a film open behind it: switches for the English and Turkish lines, text size, position and colours">

- You can turn the English and Turkish lines on and off separately.
- You can blur the Turkish line and guess first.
- You can change the text size, position and colours.

### Where it works

| | |
| --- | --- |
| **YouTube** | Videos with uploaded or automatic subtitles. It is off on Shorts. |
| **Netflix** | The subtitle lines that appear on screen |
| **Other sites** | HTML5 players whose subtitles come as a separate file |
| **Your own subtitles** | Drag a `.srt` or `.vtt` file onto the video |

If the video has no Turkish subtitles, the English lines are translated automatically.

### Keyboard shortcuts

| Key | What it does |
| --- | --- |
| `A` / `D` | Previous / next sentence |
| `R` | Play the sentence again from the start |
| `B` | Blur the Turkish line |
| `[` / `]` | Show the subtitles 0.1 seconds earlier / later |
| `\` | Reset the timing |
| `Shift` + click | Select a phrase of 2–4 words |
| `Esc` | Close the word card |

## Installation

It works in Chrome, Edge, Opera and Opera GX.

1. **[Download the extension](https://github.com/noPyp/CiftSatir/releases/latest/download/CiftSatir-eklenti.zip)** and extract the ZIP file to a folder.
2. Open the extensions page in your browser: `chrome://extensions`, `edge://extensions` or `opera://extensions`.
3. Turn on **Developer mode**.
4. Press **Load unpacked** and choose the `CiftSatir` folder that contains `manifest.json`.
5. Open a video with subtitles. If the video was already open, reload the page.

To update, download the new ZIP, extract it over the same folder, and press **Reload** on the extensions page.

## Site

**[ciftsatir.vercel.app](https://ciftsatir.vercel.app)** · You can use it without signing up.

<img src="tanitim/site-kitaplik.webp" width="100%" alt="The ÇiftSatır library: a display of classic book covers, search, and genre and level filters">

**Library.** 1000 English classics. Filter them by genre and level, or add your own EPUB book.

<img src="tanitim/site-okuma.webp" width="100%" alt="Reading A Study in Scarlet, with the meanings and example sentences of the word wonder open">

**Reading.** Tap a word in the book to see all its meanings, the sentence it is in, and examples.

<table>
<tr>
<td width="50%"><img src="tanitim/site-sahneler.webp" alt="A sentence from a book and its Turkish translation on the home page"></td>
<td width="50%"><img src="tanitim/site-dersler.webp" alt="The words of the day lesson, the daily streak and progress"></td>
</tr>
<tr>
<td><b>Scenes.</b> One-sentence scenes from the classics</td>
<td><b>Lessons.</b> Words of the day, listening, matching, grammar and a level test</td>
</tr>
</table>

## Android app

<img src="tanitim/android.webp" width="100%" alt="Four screens of the ÇiftSatır Android app: home page, library, word meaning and words of the day">

20 books come with the app. The others download when you open them and can then be read offline. The app is not open for public download yet.

## Privacy

- You can use it without an account. Words you save as a guest stay in your own browser.
- If you switch to an account, the word you star, its meaning and its example sentence are saved. The address and title of the video you are watching are not sent.
- For translations and example sentences, the word or subtitle line is sent to services such as Google Translate, MyMemory, Tatoeba, Wiktionary and Pollinations.

Details: [Privacy page](https://ciftsatir.vercel.app/gizlilik) (in Turkish)

## Known limits

- Subtitles that are part of the picture, or that come as images, cannot be read.
- On Netflix, only lines that have appeared on screen are read, and the subtitle language must be English.
- Translations and example sentences come from free services. When a service is busy, examples may be missing, and translations can contain mistakes.

## Open source

All of the extension's code is in this repository, in the [CiftSatir](CiftSatir) folder. You can read it, [report a bug](https://github.com/noPyp/CiftSatir/issues) or send your fix as a pull request. The [contributing guide](CONTRIBUTING.md) (in Turkish) explains how to start.

If the project was useful to you, pressing **☆ Star** at the top right helps other people find it.

The extension is written in JavaScript that needs no build step (Manifest V3). File structure, tests and adding a new site: [technical document](CiftSatir/README.md) (in Turkish).

---

<sub>The video in the YouTube screenshots: <a href="https://www.youtube.com/watch?v=0e3GPea1Tyg">$456,000 Squid Game In Real Life!</a>, © MrBeast. The subtitle lines are from the video's own subtitles. ÇiftSatır is not affiliated with MrBeast or YouTube.</sub>

<sub>The film in the other screenshots: <a href="https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm">Sintel</a>, © Blender Foundation, <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. The screenshots were taken with the extension while the film was playing.</sub>
