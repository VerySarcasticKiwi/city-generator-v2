# Assets and licences

## Textures

Every texture is procedural: drawn on a canvas at start-up by `src/render/textures.ts`. No image
files are shipped and no third-party artwork is used, so there is nothing to attribute. They are
part of this project's own code.

| Texture | Real tile size | What it shows |
|---|---|---|
| `facade-house` | 4 × 3 m | Lap siding, one framed window per storey |
| `facade-farm` | 4 × 3 m | Board-and-batten siding, window |
| `facade-apartment` | 3.5 × 3 m | Render with floor slab line, window |
| `facade-townhouse` | 3.2 × 3.2 m | Render with a floor band, shuttered window |
| `facade-shutters` | 3.4 × 3 m | Southern render, shuttered window |
| `facade-balcony` | 5.2 × 3.1 m | Southern flats with balconies |
| `facade-office` | 1.5 × 3.8 m | Glass curtain wall with mullions and spandrel |
| `facade-mixed` | 4 × 3.5 m | Running-bond brick, two windows |
| `facade-stone` | 4 × 5 m | Coursed ashlar with a lancet window (churches) |
| `facade-college` | 3.6 × 4.2 m | Brick with a stone band, tall window |
| `facade-school` | 6 × 4.2 m | Brick with a ribbon of classroom windows |
| `facade-hospital` | 3.6 × 4.2 m | Smooth panels, punched window |
| `facade-plant` | 6 × 1.2 m | Cast concrete and metal cladding (power plants) |
| `facade-retail` | 6 × 4.5 m | Tilt-up concrete panels, parapet, storefront |
| `facade-mall` | 12 × 14 m | Mall wall panels with an entrance storefront |
| `facade-garage` | 8.1 × 3.1 m | Open parking decks |
| `facade-industrial` | 2 × 8 m | Corrugated metal cladding, concrete plinth |
| `roof-shingle` | 2 × 2 m | Staggered asphalt shingle courses |
| `roof-tile` | 1.2 × 1.2 m | Clay tiles |
| `roof-gravel` | 6 × 6 m | Gravel-ballast flat roof |
| `roof-terrace` | 3 × 3 m | Paved roof terrace |
| `asphalt` | 6 × 6 m | Asphalt speckle |
| `setts` | 2.4 × 2.4 m | Stone setts of old-town lanes and squares |
| `concrete` | 3 × 3 m | Sidewalk slabs with 1.5 m joints |
| `grass` | 5 × 5 m | Grass blades |
| `ground` | 20 × 20 m | Subtle ground variation under lot colours |

If CC0 photo textures are added later (for example from ambientCG or Poly Haven), list each file
here with its source URL and licence.

## Code libraries

| Library | Use | Licence |
|---|---|---|
| [three](https://github.com/mrdoob/three.js) | WebGL rendering | MIT |
| [earcut](https://github.com/mapbox/earcut) (inside three) | Splitting polygons into triangles | ISC |
| [clipper2-ts](https://www.npmjs.com/package/clipper2-ts) | Boolean operations for blocks and lots | BSL-1.0 |
| [fdlibm](https://www.netlib.org/fdlibm/) | Algorithms and coefficients behind `src/gen/dmath.ts` | Sun's permissive notice |

Their notices are published with the site in `public/licenses.txt`, linked from the About panel. A
test fails when that file no longer matches the installed three.js or clipper2-ts.

## Data

Reference street statistics in `tools/reference/` (when fetched) are derived from
OpenStreetMap data, © OpenStreetMap contributors, available under the Open Database Licence
(ODbL). Only aggregate statistics are stored.
