<div align="center">

# ⚡ Kickstorm

**Fast, loud, 3D arcade football that runs in any browser, on your phone or your laptop.**

Lifelike footballers, skill moves, power shots that curl, keepers that fly, a crowd that jumps when you score, and a slow-motion replay of every goal. No install, no account.

### [▶ Play now in your browser](https://mohitkale.github.io/kickstorm/)

[![Checks](https://github.com/mohitkale/kickstorm/actions/workflows/checks.yml/badge.svg)](https://github.com/mohitkale/kickstorm/actions/workflows/checks.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-ffd23f.svg)](LICENSE)
[![Built with three.js](https://img.shields.io/badge/built%20with-three.js-000000.svg?logo=three.js)](https://threejs.org)
[![Mobile friendly](https://img.shields.io/badge/mobile-touch%20controls-1f6bff.svg)](#controls)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-25e05a.svg)](CONTRIBUTING.md)

<img src="docs/media/goal.jpg" alt="Kickstorm: a striker celebrates a goal in front of a packed night-time stadium" width="720" />

</div>

## Features

- **Lifelike footballers**: skinned human bodies with faces, hair and varied builds and skin tones, animated from real walking and running gait data, with lean, banking and an athletic ready stance
- **Training**: eight one-minute drills that teach moving, sprinting, passing, shooting, skills, tackling and switching, with the controls of the device you are on. Offered on first launch and always on the menu
- **Five ways to play**: quick match, the Kickstorm Cup (semi-final and final, with penalties if it is level), a penalty shootout, and two players on one keyboard
- **Proper football**: 5-a-side or 7-a-side, kick-offs, throw-ins, corners, goal kicks, crosses, headers, fouls, yellow cards, free kicks with a wall, and penalties
- **Skill and power**: hold to charge shots, aim with the stick, curl it with the skill button, roulette and step-over dodges, slide tackles, and stamina that drains when you sprint
- **Penalties your way**: a behind-the-taker camera; pick your corner as the taker, or guess a side and dive as the keeper
- **Weather and time of day**: day, dusk or night under the floodlights, in clear skies, rain (the ball skids) or snow (the ball slows)
- **Full 3D stadium** with an animated crowd of thousands, Mexican waves, phone flashes, floodlights, scrolling ad boards and big screens
- **Big goal moments**: slow motion, camera shake, confetti, fireworks, a roaring crowd and an instant replay from two angles
- **Stars, trophies and your record**: every match against the computer earns up to three stars, names a player of the match and lists the scorers. Fifteen trophies to unlock (hat-tricks, comebacks, nutmegs, screamers, penalty saves, the cup) and a win, draw and loss record, all kept on your device
- **Fair for newcomers**: first-timers start on Easy, and if you fall two goals behind the computer eases off a little (and tightens up if you run away with it)
- **Share your goals**: save any goal as a short video, or send it straight from your phone. It is made on your device: no account, no upload
- **Smart opponents**: teams press, cover, make runs in behind and pick passes; goalkeepers position, dive, catch and parry
- **Ball physics** with air drag, curl (Magnus effect), bounces, the woodwork and springy nets that bulge
- **Plays anywhere**: touch stick and buttons on phones and tablets, keyboard on laptops, and gamepads
- **Accessibility**: colour-blind friendly kits, reduced screen shake and flashes, big touch buttons, left-handed controls, defending help and volume
- **Six original teams** with their own kits and fans: Storm City, Volt United, Royal Comets, Lagoon Sharks, Desert Falcons and Neon Wolves

| Match night | Penalty shootout | Snow at midday | Phone controls |
| --- | --- | --- | --- |
| <img src="docs/media/gameplay.jpg" alt="Open play at night" width="220" /> | <img src="docs/media/penalty.jpg" alt="Penalty shootout in the rain" width="220" /> | <img src="docs/media/snow.jpg" alt="Daytime match in the snow" width="220" /> | <img src="docs/media/phone.jpg" alt="Phone touch controls" width="220" /> |

## Play it

**[Play the hosted version](https://mohitkale.github.io/kickstorm/)**: nothing to install and no account. New players are offered a short training session first.

To run it yourself you need [Node.js](https://nodejs.org) 22.12 or newer:

```bash
git clone https://github.com/mohitkale/kickstorm.git
cd kickstorm
npm install
npm run dev
```

Open the address it prints. To try it on your phone, open the **Network** address shown by `npm run dev` while your phone is on the same Wi-Fi.

`npm run build` creates a static site in `dist/` that you can host anywhere (GitHub Pages, Netlify, Cloudflare Pages, any web server).

## Tests

```bash
npm test              # match rules: scoring, clock, fouls and penalty shootouts
npm run test:browser  # builds the game, then plays it in Chrome at laptop and phone size
```

The browser test starts a real match and fails if anything is logged as an error. It uses the Google Chrome you already have; set `CHROME_PATH` if it is somewhere unusual. Both run on every pull request.

## Controls

| Action | Phone / tablet | Keyboard | Gamepad |
| --- | --- | --- | --- |
| Move | Left thumb anywhere on the left side | WASD or arrows | Left stick |
| Shoot (hold to power up) | SHOOT | K or X | B / RT |
| Pass (tap) / lofted ball or cross (hold) | PASS | J or Z | A |
| Skill move / curl a shot (hold while shooting) | SKILL | L or C | X |
| Sprint | Push the stick to the edge of its ring | Shift | RB |
| Tackle / slide / switch player (defending) | TACKLE / SLIDE / SWITCH | K / L / J or Q | B / X / A |
| Pause | ❚❚ | Esc or P | |
| Share the goal (during its replay) | Share this goal | V | |
| Penalty as keeper: pick a side, then dive | Stick + any button | Direction + any action key | Stick + any button |

When you are defending and take your thumb off the stick, your player closes down the ball for you, so phone play never feels like a fight with the controls. You can turn this off in Settings.

**Two players on one keyboard** (pick *2 players* on the menu):

| Action | Player 1 | Player 2 |
| --- | --- | --- |
| Move | WASD | Arrow keys |
| Pass / Shoot / Skill | F / G / H | , / . / / (or numpad 1 / 2 / 3) |
| Sprint / Switch | Left Shift / R | Right Shift / M (or numpad 0) |

Two gamepads also work: each pad drives one player.

## Share a goal

Tap **Share this goal** during a replay (or press V), or **Share your last goal** at full time. The game plays the goal back once, records it, and gives you a clip of about nine seconds with the score and the scorer on it: wide on a laptop, upright on a phone held upright. Send it with your phone's share menu, or save the video or a picture.

<img src="docs/media/share.jpg" alt="The share card on a phone: a clip of the goal with Share, Save video and Save picture buttons" width="480" />

Nothing is recorded until you ask, so matches run at full speed, and nothing leaves your device until you share it. The clip has no sound.

| Browser | What you get |
| --- | --- |
| Chrome and Edge 126 or newer, Safari 14.1 or newer (iOS 14) | Video, as MP4 where the device can encode it |
| Firefox, older Chrome and Edge | Video, as WebM. Some chat apps and iPhones will not play WebM |
| Anything that cannot record a canvas | A picture of the goal |

The **Share** button needs a browser that can share files: Chrome on Android, Safari, Chrome 128+ and Edge on a computer. Firefox on a computer cannot, so there you save the file instead.

## How it is built

Kickstorm is plain JavaScript on top of [three.js](https://threejs.org), bundled with [Vite](https://vitejs.dev).

```
src/
  core/     pitch size, teams, formations, difficulty, helpers
  world/    pitch, goals and nets, stadium, crowd shader, lights, weather
  actors/   skinned footballer, gait-curve animation, movement, ball physics
  game/     match rules, fouls, penalties, cup, team AI, shot maths, camera, input
  audio/    crowd, kicks, net and whistle synthesised with Web Audio
  fx/       particles, ball trail, markers
  ui/       HUD and styles
  main.js   boot, menus, game loop and event wiring
```

A few details that make it feel good:

- The simulation runs at a fixed 60 Hz, separate from rendering, so the game plays the same on a 60 Hz phone and a 144 Hz monitor
- The crowd is one instanced mesh moved entirely on the GPU, so thousands of fans cost one draw call
- Shots are aimed with projectile maths that pre-compensates for gravity, drag and curl, so the ball goes where you aim it, give or take the shooter's accuracy and the pressure on them
- Every goal records the last six seconds of play, which is replayed with cinematic cameras

## Roadmap ideas

Good places to jump in:

- **Online play.** Two browsers can play each other over WebRTC, but they first need a small server to find each other (matchmaking and signalling) and one side has to run the match. Kickstorm is a static site with no server, so this is the biggest open piece of work
- Motion-captured animation for kicks, tackles and celebrations
- Commentary and chants
- More teams, kits and stadiums
- Season or league mode

See [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and open an [issue](https://github.com/mohitkale/kickstorm/issues/new/choose) with ideas or bugs.

## Credits and licence

Made by [Mohit Kale](https://github.com/mohitkale). Code and generated content are released under the [MIT licence](LICENSE). The footballer bodies are built from the CC0 [MakeHuman](https://github.com/makehumancommunity) base mesh with the script in `tools/human`; everything else (textures, crowd, sound) is generated in code. See [ASSETS.md](ASSETS.md). All teams, sponsors and players are fictional.
