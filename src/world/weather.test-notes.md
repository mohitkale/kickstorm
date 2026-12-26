# Weather notes

```js
import { Weather } from './world/weather.js';
const weather = new Weather(scene, renderer, stadium, quality); // after buildPitch + new Stadium
weather.set({ sky: 'night', weather: 'rain' });      // blends over ~1.5 s
weather.set({ sky: 'day', weather: 'clear' }, true); // instant
// each frame, after stadium.update:
weather.update(dt, camera);
ball friction: BALL.rollFriction * weather.ballFriction
hud text: weather.label // 'Night · Rain'
```

- **sky** (`night` | `dusk` | `day`): own sky dome (stadium dome hidden), stars + moon at night, clouds + sun by day; hemi/key/fill light colours and intensities; fog colour/range; `renderer.toneMappingExposure`; floodlight glow sprites and panel brightness (on at night/dusk, mostly off by day).
- **weather** `rain`: GPU streaks around the camera, overcast sky, closer greyer fog, brighter flood halos, glossier darker turf; `ballFriction` 0.8.
- **weather** `snow`: drifting flakes, overcast sky, closer whiter fog, lighter turf; `ballFriction` 1.25.
- **clear**: no particles, `ballFriction` 1.
- Particles: 800 / 1500 / 2500 for low / medium / high; one draw call each; no buffer updates per frame.
- `dispose()` removes everything and restores the stadium sky and turf.
