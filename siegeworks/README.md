# Siegeworks

A two-player siege game for one laptop and two phones. The laptop shows the castle in 3D and plays out each phase like a short film. Each phone is one commander's private screen for secret orders. The full rules are in [RULES.md](RULES.md).

## Put it on GitHub Pages

1. Create a new public repository on GitHub, for example `siegeworks`.
2. Upload everything in this folder to the root of the repository. On github.com, use **Add file → Upload files**, drag the contents in (not the folder itself), and commit.
3. Go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, then **Save**.
4. After a minute the site is live at `https://<your-name>.github.io/siegeworks/`.

Everything is static: there is no build step and no server to run. The three.js, PeerJS and QR libraries and the fonts are all included in `vendor/` and `fonts/`.

## Play

1. On the laptop, open `…/siegeworks/board.html` (or the home page, then **Open the board**). Full screen works best.
2. Choose a map and, if you want, a time limit for orders.
3. Each player scans their side's QR code: one for **Attack**, one for **Defend**. They can also open `play.html` and type the game code.
4. Press **Begin the siege**. Both players prepare on their phones (a commander, then the army or the fortifications), and the siege starts.

To play alone, tick **Let the computer play** for one side. To watch the computer play itself, tick both.

### First game

New players don't need to read the rules first:
- During setup, each phone offers one-tap recommendations: an army, a set of defences, hiding places, and a commander marked as a good first choice.
- On the first two days, an **advisor** card on each phone explains what to focus on and suggests orders, each with a reason. Tap **Add** for one, or **Add all**.
- After that, the advisor shrinks to a bar you can open at any time.

### Controls on the laptop

| Key | What it does |
|---|---|
| `M` or `T` | Show or hide the flat map of the castle |
| `F` | Switch between the automatic camera and a free camera (drag to turn, scroll to zoom) |
| `Space` | Skip to the end of the phase being shown |
| `2` | Show the phase at double speed |

If the laptop page is reloaded mid-game, the lobby offers **Resume the siege**. The phones reconnect on their own.

## How the phones connect

The laptop and phones talk directly over WebRTC, using the free PeerJS service only to find each other. This works best when everyone is on the same Wi-Fi. Some mobile networks, and strict office or school networks, block direct connections. If a phone can't connect, switch it to the same Wi-Fi as the laptop.

Hidden information stays hidden: the laptop runs the game and sends each phone only what that commander knows.

## Testing on one computer

Open `board.html?local=1`. The links under the QR codes then open both phones as tabs in the same browser, with no network needed.

## Files

```
index.html          home page
board.html          the laptop: lobby, 3D board, referee
play.html           the phone controller
css/                board and phone styles
js/engine/          rules, resolution, hidden-information views, computer players
js/net/             PeerJS and local transports, the referee (host.js)
js/board/           3D world, effects, soldiers, sky, camera director
js/phone/           phone app and pre-game setup
js/shared/          castle plan (SVG) and icons
tools/sim.mjs       balance simulator: node tools/sim.mjs 300 all
tools/fuzz.mjs      random-order stress test for the rules engine
vendor/, fonts/     three.js r187, PeerJS 1.5, qrcode-generator, Pirata One, Alegreya Sans
```

## Tuning

All the numbers (relief days, costs, unit strengths, commanders) are in `js/engine/data.js`. The combat maths is in `js/engine/resolve.js`. After a change, run `node tools/sim.mjs 300 all` (Node 18 or later) to see how the computer players fare on each map.
