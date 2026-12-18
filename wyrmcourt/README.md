# Wyrmcourt

A two-player strategy game in the spirit of chess, with dragons, wizards, archers, griffins and golems.
Play a friend on one screen, or play the computer. No dice, nothing hidden; a game takes about twenty minutes.

It is a static website: plain HTML, CSS and ES modules, with three.js bundled in `vendor/`. There is no build
step and every path is relative, so it runs from any folder, including a GitHub Pages project subfolder.

## Play it locally

Browsers will not load ES modules from `file://`, so serve the folder:

```sh
cd wyrmcourt            # this folder
python3 -m http.server 8000
```

Then open <http://localhost:8000/>.

## Put it on GitHub Pages

1. Create a repository (or use an existing one) and copy this whole folder into it, either at the root or in a
   subfolder such as `wyrmcourt/`.
2. Commit and push.
3. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, pick the branch
   (for example `main`) and the folder (`/ (root)`), and save.
4. After a minute the game is live at `https://<user>.github.io/<repo>/` (add `wyrmcourt/` if you used a
   subfolder).

Nothing needs configuring. If you serve it from somewhere else, make sure `.js` files are sent as
`text/javascript` (every normal web server does this).

## How to play

Open **How to play** on the start screen, or press **Rules** during a game, for the full rules with a diagram for
every piece. In short:

- Click one of your pieces to see where it can go: gold dots are moves, red rings are captures, crosshairs are an
  archer's shot or a wizard's bolt (the shooter stays put), and teal swirls are a wizard's swap.
  Click a marked square to play. Hover a marker to preview the move.
- Click an enemy piece to see every square it threatens.
- **Threats** shades every square your opponent attacks. **Flat board** switches to a top-down 2D board.
- Win by checkmating the enemy monarch. If it is your turn and you have no legal move at all, you lose.

Controls: drag to turn the camera, scroll or pinch to zoom, **Camera** resets the view. Keys: `Esc` deselect,
`U` undo, `F` flip, `T` threats, `V` flat/3D board, `M` sound, `H` rules, `C` camera.

Against the computer, **Undo** takes back your last move and the computer's reply. Games are saved in the browser
as you play; the start screen offers **Resume last game**.

## What's in the folder

| Path | What it is |
| --- | --- |
| `index.html`, `css/style.css` | Page and interface |
| `js/main.js` | Game flow: input, computer player, clocks, saving, panels |
| `js/engine/` | Rules (`rules.js`), computer player (`ai.js`, run in `ai-worker.js`) |
| `js/view3d/` | 3D board, lighting, markers, effects and piece models (three.js) |
| `js/view2d.js` | Flat SVG board |
| `js/ui/` | Piece glyphs, side panels, rules overlay content |
| `js/audio.js` | Small synthesized sound effects (no audio files) |
| `fonts/` | IM Fell English and Alegreya Sans (SIL Open Font License) |
| `vendor/` | three.js r187 and licences |
| `tools/` | Developer tools: rules tests and AI self-play (`node tools/test-rules.mjs`) |

## Requirements

Any current desktop browser (Chrome, Edge, Firefox, Safari 16.4+) with WebGL 2. Tablets work with touch. If 3D is
unavailable the game falls back to the flat board.

## For developers

URL switches, handy for testing: `?view=2d` starts on the flat board, `?autostart=local` or
`?autostart=ai&side=dusk&level=hard&clock=5` skips the start screen, `?dpr=1` caps the pixel ratio,
`?pieces=placeholder` uses simple stand-in models, `?noworker` runs the computer on the main thread.

`?still=1` stops the animation loop for automated tests; `window.__dm` then exposes `render()`,
`advance(ms)`, `state()`, `select(sq)`, `click(sq)`, `hover(sq)`, `play(move)`, `undo()`, `newGame(opts)`,
`legal()`, `screenPos(sq)` and `action(name)`. Squares are numbered `rank * 8 + file` (a1 = 0, h8 = 63).

## Credits and licences

three.js (MIT). IM Fell English, Alegreya Sans (SIL OFL 1.1). Licence texts are in `vendor/licenses/`.
