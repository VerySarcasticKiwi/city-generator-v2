# City Generator v2

Generates realistic, to-scale North American cities (2D and 2.5D) in the browser from a set of sliders. Everything runs client-side from a seed: the same seed and settings always give the same city.

## Run

```sh
npm install
npm run dev      # local dev server
npm test         # unit tests (Vitest)
npm run build    # type-check and build the static site into dist/
```

Add `?slow=3000` to the URL to insert a 3 s blocking stage in the worker, to check the UI stays responsive and Cancel works.

## Layout

- `src/params.ts` the one typed parameter object shared by UI and worker, with slider definitions, clamping and the density warning.
- `src/gen/rng.ts` seeded PRNG (mulberry32) with a named stream per stage.
- `src/gen/pipeline.ts` ordered generation stages; `worker.ts` runs it, `client.ts` drives the worker from the page (cancel terminates and respawns it).
- `src/render/MapView.ts` Three.js orthographic map: drag to pan, wheel or pinch to zoom, double-click to fit.
- `src/ui/` slider panel and scale bar.

## Units

1 world unit = 1 metre. x grows east, y grows north, origin at the south-west corner of the city.

## Plan

See `tasks/plan.md` and `tasks/todo.md`.
