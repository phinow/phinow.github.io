# KeyShift

See and hear a piano tutorial in the key you play it in. Open a tutorial recorded in Eb, pick Db, and KeyShift shows the notes falling onto a keyboard in Db, plays the tutorial audio in Db, and lists every chord in both keys.

- **Open a tutorial:** any audio or video file (MP4, MOV, M4A, MP3, WAV), up to 40 minutes. From MP4, MOV and M4A files KeyShift reads only the sound, so a large screen recording opens in seconds without filling the memory. On a phone, screen-record the YouTube video with sound on, then open the recording.
- **Record a tab (desktop Chrome or Edge):** press Record a tab, pick the YouTube tab, turn on "Also share tab audio", play the part you want, then press Stop recording.
- **Transcription settings** let you choose a section, sensitivity and model. Best uses Sony's hFT-Transformer for piano. Quick uses Spotify's Basic Pitch for a faster estimate. Try Low sensitivity when the teacher talks. Speech, pedals, other instruments and overlapping harmonics can all affect note detection.
- **Transcribe** starts on upload. On a computer you can work on 20 minutes at a time. On phones the first minute uses Quick by default, with a two-minute section limit. Stop keeps the notes already found.
- **Played in** is the estimated original key. Correct it if needed, then pick your target under **Play in**. Choose Nearest, Up or Down in Transcription settings.
- **Keyboard** fills every sounding key. Blue indicates notes below middle C and orange indicates middle C and above. These are approximate hand assignments. Tap or hold a key to preview it. On narrow screens use Zoom in for larger keys and Fit keys to see the full range.
- **Speed** adjusts the recording, piano, falling notes and playhead together from 25% to 100%, in 5% steps. Four presets sit below the slider. A streaming overlap-add time stretcher keeps pitch independent of tempo. Extreme settings can sound less natural.
- **Player** lets you hear the recording, the detected notes or both. Drag the falling notes or use the timeline to seek, jump by chord or loop a section. Restart sound recreates the browser audio output at the current position.
- **Chord chart:** big name in the new key, small name as the tutorial plays it. Tap one to jump there.
- **Save:** a MIDI file and a chord sheet, both in the new key.
- **Private:** both note models run in the browser. Files are not uploaded.

Keys: Space plays or pauses, Left and Right move by chord, L loops the chord.

## Changing it

`index.html` is built from `source/`. Do not edit it by hand.

```
cd keyshift/source
npm ci
npm test
npm run build
```

The build writes `../index.html` (the app, the quick model and the example's notes). The other files the page loads sit next to it and are not built:

- `ort/`: onnxruntime-web 1.31.1 (`ort.webgpu.min.mjs` for WebGPU, `ort.wasm.min.mjs` for the processor; the `.wasm` files are stored gzipped and unpacked in the browser)
- `models/hft-freq.onnx`, `models/hft-time.onnx`: hFT-Transformer, int4, from the npm package `qinerduo-hft-models` 1.0.0 (sha256 `86a5ed2b…` and `c8552405…`)
- `piano/`: Salamander Grand Piano samples, one every three semitones
- `demo.mp3`: the example, played with those samples
- `coi-serviceworker.min.js`: turns on cross-origin isolation on GitHub Pages so the processor path can use several threads (the page reloads once on the first visit)

## Credits

- hFT-Transformer by Sony Group Corporation (Toyama et al., ISMIR 2023), MIT License. Trained on MAESTRO, which is licensed CC BY-NC-SA 4.0, so keep this page non-commercial.
- onnxruntime-web by Microsoft, MIT License. coi-serviceworker, MIT License.
- Salamander Grand Piano by Alexander Holm, CC BY 3.0.
- Basic Pitch by Spotify, Apache License 2.0.
- mp4box.js, BSD 3-Clause License.
- Space Grotesk and DM Sans via Fontsource, SIL Open Font License 1.1. The build embeds their licenses.
- TensorFlow.js, Apache License 2.0. @tonejs/midi, MIT License.
