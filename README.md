# LogicSim

LogicSim is a logic-gate simulator that runs in the browser. Drop gates, chips, and wires on a canvas that pans and zooms. Wires show live 3-state values. You can pack a circuit into a custom chip and edit that chip later. The sidebar starts with Jonah's 8-Bit CPU Pack.

Notes are frames you can draw around a section of a circuit. A note has a title, a short description, and a color. Dragging a note moves every part inside it. Notes do not change how the circuit runs, and they are saved in exports. They work on the main board and inside custom chips.

## Run

```bash
npm install
npm run dev
```

Open the URL Vite prints. The first visit loads a demo board where 20 + 10 reads `1E` on the hex displays.

- `npm run dev` starts the development server
- `npm run build` typechecks and builds for production
- `npm test` runs the simulation tests, including a scripted game of Pong

The workspace and chip library save in `localStorage` on every change. Export and Import use that same JSON.

## Play Pong

The packaged game is [examples/pong-cartridge.json](examples/pong-cartridge.json). On the site it is also at [pong-cartridge.json](https://jonah3065.github.io/logicsim/pong-cartridge.json).

1. Click **Import**.
2. Choose `examples/pong-cartridge.json`, or the `pong-cartridge.json` file downloaded from the site.

Import replaces the open board with the cartridge. Export first if you want to keep the board you are on.

### Controls

- **Arrow Up** and **Arrow Down** move the player paddle
- **Space** serves. Hold it to release the ball
- The AI paddle follows the ball
- The right edge scores for the player. The left edge scores for the AI
- Hits, wins, and losses play a beep

The sections on the board and inside the chips are labeled with notes: the screen counter, both paddles, both ball axes, hit detection, scoring, the serve button, and the sound effects.

## Phone

LogicSim can be installed on an iPhone home screen. The click-by-click setup is in [PHONE.md](PHONE.md). Cloud sign-in is optional and stays empty until you add your own keys.

The simulator is at [jonah3065.github.io/logicsim](https://jonah3065.github.io/logicsim/). The source is at [github.com/Jonah3065/logicsim](https://github.com/Jonah3065/logicsim).
