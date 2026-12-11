# Portfolio web demo

A static build of the SolAdapt web app that runs without the Node/PostgreSQL backend,
so it can be hosted on GitHub Pages.

Build it with:

```bash
npm ci
npm run build:demo   # output in mobile/dist-demo
```

Normal development and mobile builds are unchanged: everything here only switches on
when `EXPO_PUBLIC_DEMO_MODE=true`.

| Backend feature | What the demo uses instead |
|---|---|
| Hourly forecast, temperature, UV | Live Open-Meteo forecast for Melbourne CBD |
| Tree shade (`tree_canopies`) | Live City of Melbourne open data (`tree-canopies-2021-urban-forest`) |
| Drinking fountains | `data/drinking_fountains_prepared.csv`, bundled |
| Service-area check (PostGIS) | `data/municipal_boundary.geojson`, point-in-polygon in the browser |
| Walking routes (Google Routes) | OpenStreetMap foot routing, straight-line estimate as fallback |
| Google Maps on web | Leaflet + OpenStreetMap/CARTO tiles (no API key) |
| Thermal model (Flask) | The same Experiment 5 random forest, exported to `thermalModel.json` and run in the browser |
| Activity recommendation | The same `server/utils/activityForecast.js` rules and deterministic recommendation text; no Gemini or RAG retrieval |
| Place search | A short list of City of Melbourne places |

The visitor's location is fixed to Melbourne CBD so the demo works from anywhere.
