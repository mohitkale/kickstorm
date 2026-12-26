# Assets and licences

Kickstorm ships with **no third-party art, audio or font files**. Everything you see and hear is generated in code at runtime, so the whole game is covered by the project's [MIT licence](LICENSE).

| What | How it is made | Licence |
| --- | --- | --- |
| Players, kits, numbers | Built from three.js primitives in `src/actors/playerModel.js`, animated procedurally | MIT (this repo) |
| Stadium, crowd, floodlights, ad boards, big screens | Generated geometry, canvas textures and shaders in `src/world/` | MIT (this repo) |
| Pitch markings and grass | Drawn on a canvas in `src/world/pitch.js` | MIT (this repo) |
| Ball design | Canvas texture in `src/actors/ball.js`, an original panel pattern | MIT (this repo) |
| Crowd, kicks, net, whistle, drums | Synthesised live with the Web Audio API in `src/audio/audio.js` | MIT (this repo) |
| Icons and logo | Hand-written SVG in `public/favicon.svg` | MIT (this repo) |
| Fonts | The visitor's system UI font (no font files are bundled) | n/a |

## Libraries

| Library | Use | Licence |
| --- | --- | --- |
| [three.js](https://github.com/mrdoob/three.js) | 3D rendering | MIT |
| [Vite](https://github.com/vitejs/vite) (dev only) | Dev server and build | MIT |

## Names

All teams (Storm City, Volt United, Royal Comets, Lagoon Sharks, Desert Falcons, Neon Wolves), sponsors on the ad boards and player designs are fictional. Any resemblance to real clubs, leagues, brands or people is unintended.

If you contribute an asset, it must be your own work or carry a licence that allows public use and modification (CC0, CC-BY or MIT style). Add it to the tables above in the same pull request.
