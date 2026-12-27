# Contributing to Kickstorm

Thanks for wanting to make Kickstorm better. Bug fixes, gameplay tuning, performance work, accessibility and new features are all welcome.

## Quick start

```bash
git clone https://github.com/mohitkale/kickstorm.git
cd kickstorm
npm install
npm run dev        # opens on http://localhost:5173 and on your LAN for phone testing
```

`npm run build` makes a static build in `dist/` that you can host anywhere.

Before you open a pull request, run `npm test` (match rules, about a second) and `npm run test:browser` (plays the built game in your installed Chrome). `node test/browser/frame-times.js` prints frame times with and without a goal clip being recorded; add `phone` for a phone-sized screen and a slowed-down processor. If you change a rule, add or update a test in `test/unit/`: `helpers.js` there gives you a real match without a renderer.

Useful URL flags while developing:

| Flag | What it does |
| --- | --- |
| `?quality=low` / `medium` / `high` | Force a graphics preset |
| `?manual=1` | Pause the render loop; step frames with `__kickstorm.step(1/30)` from the console |

In the console, `__kickstorm.simulate(120)` fast-forwards two minutes of the current match and returns the score and stats, which is handy for tuning the AI.

## Where things live

```
src/
  core/       constants (pitch size, teams, formations, difficulty) and helpers
  world/      pitch, goals with springy nets, stadium, crowd, lights
  actors/     player model and animation, player movement, ball physics
  game/       match rules, AI, actions (pass/shot maths), camera, input
  audio/      synthesised crowd, kicks, whistle
  fx/         particles, ball trail, markers
  ui/         HUD and styles
  main.js     boot, menus, game loop, event wiring
test/
  unit/       match rules, run in Node
  browser/    plays the built game in Chrome
```

## Ground rules

- **Feel first.** Changes should keep controls responsive and the frame rate steady on a mid-range phone. If you add something heavy, put it behind the `high` quality preset.
- **Original content only.** No real clubs, leagues, player likenesses or other games' branding. Assets must be your own or under a licence that allows public use; list them in [ASSETS.md](ASSETS.md).
- **No new runtime dependencies** without a short reason in the pull request.
- Keep pull requests focused: one fix or feature per PR, with a clear description and, for visual changes, a screenshot or short clip.
- Test on a phone-sized viewport (for example 844 x 390) and a laptop-sized one.

## Reporting bugs and ideas

Use the [issue forms](https://github.com/mohitkale/kickstorm/issues/new/choose). For bugs, say which device and browser you used and what you expected to happen.

By contributing you agree that your work is released under the project's [MIT licence](LICENSE) and that you follow the [code of conduct](CODE_OF_CONDUCT.md).
