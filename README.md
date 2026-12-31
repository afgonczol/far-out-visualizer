# FAR OUT ☮ — a psychedelic music visualizer

Old-school Windows Media Player / Winamp-style visuals, rebuilt with WebGL2 and melted a little.
It listens to **whatever your computer is playing** — including **YouTube Music**, Spotify, SoundCloud, anything — and turns it into tunnels, mandalas, fractals, liquid light shows and lava lamps that react to the beat.

![All 28 scenes](docs/scenes.jpg)

- **28 scenes**: a 1967 liquid light show, the Flower of Life, an ever-growing sunflower, 3D soap-film caverns, beat-pulsed hex tunnels, Julia fractals, a giant peace sign, a "Media Player 2002" bars homage, and more
- **Endless surprises**: press `X` and it invents a brand new scene. Press `L` to keep the ones you love
- **It knows when the drop hits**: real kick, tempo and drop detection. Scenes change on the bar, slam on the drop, and turn over when a new song starts
- **10 colour palettes** and a **mirror mode** that turns any scene into a kaleidoscope
- **Paint** with the mouse, or hold the right button for a gravity well that bends everything
- **Save pictures and video clips**, with sound
- **Clean screen**: no titles or text over the visuals. Controls appear when you move the mouse and get out of the way
- No accounts, no servers, nothing leaves your machine

> ⚠️ **Photosensitivity warning:** contains flashing lights and fast motion. **Soft flashes** (in the Look tab, or "start gently" on the start card) turns beats into slow swells, and `[` lowers the intensity. These make it gentler, but they are not a medical safeguard: if you have photosensitive epilepsy, please skip this one.

---

## Quick start (pick one)

### Option A — Desktop app (recommended: hears everything, nothing to pick)

Captures all system audio directly (Windows WASAPI loopback). Just press play in your browser.

Requirements: [Node.js](https://nodejs.org) 18+ on Windows.

```bash
git clone https://github.com/afgonczol/far-out-visualizer.git
cd far-out-visualizer
npm install
npm start
```

Or double-click **`start-app.bat`** (downloads Electron on the first run, then launches).

Then play music on [music.youtube.com](https://music.youtube.com) in your normal browser. The visualizer starts listening by itself, follows along if you plug in headphones, and remembers its window and your settings. Press `F` for fullscreen.

### Option B — Chrome / Edge

Browsers can't hear other apps on their own, so you share the tab with its audio:

1. Double-click **`start-chrome.bat`** (needs Node.js or Python 3; it serves the page on `http://localhost:5177` and opens it).
   Or run `npm run web` or `python -m http.server 5177` in this folder and open <http://localhost:5177> yourself.
2. Start music in a normal tab at music.youtube.com.
3. In Far Out, click **Listen to my music**.
4. Pick the **tab** that's playing and switch on **"Also share tab audio"**.
   *(Or pick **Entire Screen** and switch on **"Also share system audio"** to hear everything.)*
5. Press `F` for fullscreen. The music keeps playing in its background tab.

Use Chrome or Edge on a computer. Firefox and Safari don't support tab-audio capture.

### No music handy?
Click **Demo beat** for a built-in groove, **Play files** (or drop them anywhere) for your own MP3 / FLAC / WAV / OGG / M4A, **Microphone** to listen to the room, or **Just watch**.

---

## Controls

Move the mouse to show the control bar. `G`, `T` and `?` open the drawer with every scene, every setting and this list.

| Key | Action |
|---|---|
| `Space` / `→` | next scene |
| `←` | back to the last scene |
| `1`–`9`, `0` | the first ten scenes |
| `X` | surprise me: invent a new scene |
| `L` | love this scene: comes up more often (and saves a surprise) |
| `Del` | never show this one again (undo it in the gallery) |
| `A` | auto-journey on/off |
| `V` | next colour palette |
| `K` | mirror mode: off, 2, 4, 6, 8, 12 ways |
| `[` / `]` | intensity down / up |
| `F`, `F11` or double-click | fullscreen |
| `H` | hide every bit of UI |
| `G` / `T` / `?` | scene gallery / look and settings / shortcuts |
| `S` | save a picture |
| `R` | record a clip, press again to stop (5 minutes at most) |
| `C` | change what it listens to |
| `O` | play music files |
| `P` / `M` | pause files / mute files and the demo |
| `Q` | picture quality (auto / low / medium / high / ultra) |
| drag | paint |
| right-drag | gravity well |

Pictures and clips go to `Pictures\Far Out` from the desktop app, and to your Downloads folder from a browser.

## Troubleshooting

- **"No sound yet"** — in the Chrome picker, *Also share tab audio* (tab) or *Also share system audio* (screen) must be on. Press `C` to pick again. The **Sound** tab shows a live meter of what it hears.
- **Too jumpy, or barely moving?** — adjust **Sensitivity** in the Sound tab.
- **Visuals freeze when another window covers Far Out (Chrome)** — Chrome pauses hidden windows. Put Far Out fullscreen or on a second monitor, or use the desktop app, which keeps rendering.
- **Choppy on a weak GPU** — quality is on *Auto*, which lowers the resolution until it runs smoothly. Press `Q` to choose for yourself.
- **"This browser can't do WebGL2"** — turn on hardware acceleration in the browser's settings and update your graphics driver.
- **Audio capture button disabled** — the page must be served from `localhost` or `https`, not opened as a plain file.

## How it works

Audio goes through the Web Audio `AnalyserNode` into a log-spaced spectrum, an oscilloscope waveform, four auto-gained frequency bands, and beat, tempo and drop detection. A WebGL2 video-feedback loop (the same trick behind MilkDrop and WMP "Ambience") warps, rotates and hue-shifts the previous frame, then paints new audio-driven shapes over it. A post pass adds the mirror, bloom, chromatic aberration, palette and tonemapping. Everything is worked out per second rather than per frame, so it looks the same on a 60 Hz laptop and a 240 Hz monitor. Captured audio is only analysed, never played back, so there's no echo.

```
index.html           page and UI markup
src/style.css        styles
src/audio.js         capture, files, analysis (beats, tempo, drops), demo synth
src/shaders.js       GLSL: warp, 15 shapes ("emitters"), post
src/scenes.js        scenes, colour palettes, the surprise generator
src/director.js      crossfades, history, auto-journey
src/renderer.js      WebGL: feedback loop, previews, quality
src/main.js          settings, input, UI, main loop
electron/            desktop app (system-audio loopback)
serve.js             tiny local web server for the browser version
test/                tests: npm test
```

**Add a scene:** copy a line in `src/scenes.js` and play with the numbers. **Add a shape:** write a `vec3 emit(vec2 p)` in the `EMITTERS` list in `src/shaders.js`; scenes and surprises can use it by name straight away.

## License

MIT
