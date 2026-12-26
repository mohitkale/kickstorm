# Assets and licences

Kickstorm ships with **no third-party audio or font files**, and the only third-party art is the footballer body, which comes from the CC0 (public domain) MakeHuman project. Everything else you see and hear is generated in code at runtime.

| What | How it is made | Licence |
| --- | --- | --- |
| Footballer bodies (mesh, skeleton, skin weights, eyes) | Built offline by `tools/human/build_human.py` from the [MakeHuman](https://github.com/makehumancommunity/makehuman) base mesh, shape targets, default rig, weights and low-poly eyes, saved as `public/models/footballer-*.bin` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (MakeHuman assets, released as CC0 by Data Collection AB, Joel Palmius and Jonas Hauquier) |
| Kits, numbers, hair and boot colours | Painted on the body by a shader in `src/actors/humanModel.js` | MIT (this repo) |
| Player animation | Procedural, in `src/actors/playerModel.js` and `src/actors/humanModel.js` | MIT (this repo) |
| Fallback simple players | three.js primitives in `src/actors/playerModel.js`, used only if the body model cannot load | MIT (this repo) |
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
