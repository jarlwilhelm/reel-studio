# Reel Studio

Phone-installable web app for making branded stem-breakdown videos (9:16) for Shorts and Reels.

- Load stems (drums, bass, other → "Harmony", vocals) — each becomes a colored row with a scrolling waveform
- Pop-up names when a part comes in
- Your video or image in the top box, your logo/channel at the bottom
- Records a 1080×1920 video you can save or share

Open the GitHub Pages URL in Chrome on Android and tap **Install**.

## Splitting

"Choose song" → pick up to 2 minutes → **Split into parts**. Runs on the phone with HT-Demucs 6-stem
(drums, bass, guitar, piano, vocals, other); "other" is further divided into **Melody** (high) and **Harmony** (low).
The splitter (~143 MB, `models/`) downloads once and is kept on the phone. Credits and licenses: `models/README.md`, `vendor/ort/`.
