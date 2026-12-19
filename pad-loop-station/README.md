# Loopadicious

Loop + pad + delicious. A black and white web app for church: loops on the left, worship pads on the right.

- **Pads:** all 12 keys, four to a row. Tap a key to start, tap another to crossfade, and press Stop pad (or Esc) to cut it off at once. Five sounds: Warm, Shimmer, Strings, Air and Ambient. Ambient was matched to a recording of the Worship Pad app in C: soft tones from middle C up, very wide, with the same tone balance, reverb wash and gentle movement, and a slow swell when it starts from silence (a crossfade from another pad stays smooth and even). It is made live like the others, from no recordings. Three chords: Open (root and fifth, fits major and minor songs), Major and Minor. The pads are made live in the browser, so there are no pad files and no loop point.
- **Loop slots:** a 3 by 3 box. Worship: 3/4, 4/4, Finger snap. Praise: Woro, Highlife, Praise. More: three spare slots to fill and rename later. Drop a file on a slot (or tap it to choose one). The ••• button on each slot sets its tempo, checks the loop, trims, replaces, renames or clears it. **+ Slot** adds another. Keys 1 to 9 pick a slot, Space plays or stops.
- **Long files:** anything over 30 seconds opens the trimmer. Pick the tempo, 3/4 or 4/4, how many bars (1, 2, 4 or 8) and where it starts, preview it, then keep just that loop. Only the trimmed part is saved, so a big WAV becomes a small loop. Use **Trim** in a slot's ••• menu to shorten a loop later.
- **Tempo:** set it with +/-, the slider or Tap tempo; the pitch stays the same and every hit lands exactly on the grid (no doubled or chopped hits). At a loop's own tempo the original recording plays untouched. Loops play on the browser's audio thread, so a busy computer cannot make them stutter. While a loop plays, a tempo change takes over on the next beat. Pick another loop and it switches at the next bar, at the end of the loop, or straight away.
- **Saved tempo per slot:** set the tempo for a slot and press **Save tempo** (or type it in **Play at** in the slot's ••• menu). Whenever you pick that slot, it plays at that tempo. While a loop is playing, the loop you are on keeps its tempo and the new one comes in at its saved tempo on the switch, so going from a 72 BPM worship loop to a 120 BPM praise loop is one tap. Slots with no saved tempo keep the tempo that is set. Press **Tempo saved** again to clear it. MP3, WAV, M4A and AIFF all work, and loops stay saved in the browser on that device.
- **Check loop:** in a slot's ••• menu. Tells you if the loop's end does not meet its start cleanly (a click each time it repeats), if the file is not a whole number of beats (each pass would land early or late), or if its own tempo is set wrong. New loops are checked as you add them.
- **Self-test:** the link at the bottom of the app (`test.html`). Plays test loops through the real player and checks them sample by sample (own tempo, other tempos, every kind of switch, and playing while the computer is frozen), then checks every loop saved in your slots. It only reads your loops and settings.
- **Backup:** the Backup button saves every loop and setting (slots, names, saved tempos, pads, colours) in one `.loopadicious` file. Keep it on a USB stick or in a cloud folder. On another computer, open Loopadicious, press Backup, then Import backup (or drop the file on the app). The file is checked in full before anything changes, and a restore replaces the loops and settings in one step, so a damaged file changes nothing. A dot on the Backup button means your loops or slots changed since the last backup.
- **Phones:** on a phone the app opens as pads only, sized for thumbs. The **Loops** switch at the top shows the loops too, on the same page above the pads (three slots across, compact player). The switch works on any device and is remembered on that device; `?view=pads` and `?view=full` in the link do the same. Hiding the loops stops a loop that is playing.
- **iPhone sound:** iPhones mute web audio in silent mode unless the page says it plays music. The app says so (iOS 17 and later) and, on older iOS, keeps a silent audio track running, so pads play with the silent switch on.
- **Coming back to the app on iPhone:** iPhones can leave web audio silent or stuck after you switch away and come back, most of all in apps saved to the Home Screen. Each time you come back, the app builds a fresh audio engine and puts back the pad and loop that were playing. If the phone wants a touch first, it says "Tap anywhere to bring the sound back", and that tap brings the pad back rather than switching it off. A tap never waits on a stuck engine.
- **Convert to WAV:** the button next to Add loop files. Pick MP3, MP4 (audio or video), M4A, OGG and other files and each comes back as a WAV to save (or Save all into one folder). Sample rate is the file's own by default (or 44.1 / 48 kHz), 16-bit or 24-bit. It runs on the device; nothing is uploaded. The start and end clean-up is the same one the app uses for loops, so a converted loop lines up exactly.
- **Invert colours:** the button at the top switches between white on black and black on white. It remembers your choice.
- **Chords:** the **Chords** switch at the top opens a slim strip that names the chord you are playing on a MIDI keyboard, with its notes, a small piano and your last eight chords. Connect the keyboard by USB, press **Connect keyboard** and allow MIDI. After that it connects by itself. Note names follow the pad's key, or pick a key. It only shows what you play: it makes no sound and does not touch the loops or pads. Works in Chrome and Edge on a computer; iPhones and iPads have no MIDI in the browser, so the switch is hidden there.
- **Always one screen:** on a computer or tablet the whole app stays visible at any window size or browser zoom, with nothing cut off and no scrolling. It packs tighter first, then shrinks if it has to. Phones still scroll.
- **Works offline:** after you open it once, it opens with no internet.

## Open it

Open the app's web address in Chrome or Safari.

**Install it like an app (recommended for Sunday):**

- **Mac, Chrome:** click **Install app** at the top of the page, or the install icon at the right of the address bar.
- **Mac, Safari (macOS Sonoma or newer):** File > Add to Dock.
- **iPhone or iPad:** Share > Add to Home Screen.
- **Android:** the browser menu > Install app.

After that it opens from its own icon, offline, with your loops and settings where you left them.

Your loops are saved in that browser on that device only. On a new device, add them once.

## Run it on your own computer

Any small web server works, because the offline feature needs `http://` rather than opening the file directly:

```
cd pad-loop-station
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Updating

When you change any file, bump `VERSION` in `sw.js` so installed copies pick up the change.

## Credits

- Fonts: Unbounded, Barlow Condensed and IBM Plex Sans, SIL Open Font License 1.1 (`fonts/`).
