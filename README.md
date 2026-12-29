# Powtracker

Live at **https://powtracker.app/**

Forecast snowfall for ski mountains worldwide over the next 3, 7 and 14 days, triangulated from
eight weather models, at the base, the middle and the summit of each mountain. Sort by snowfall,
vertical drop, base or summit elevation; filter by season pass, region and size; see it on a map
with live radar and animated model weather.

It is a static site (Vite, React, TypeScript) plus a few Node scripts that build its data. There
is no server: the browser loads a snapshot for the rankings and fetches live model data straight
from Open-Meteo when a mountain is opened.

Built for a phone first: search and the snowfall period stay pinned, filters open as a sheet,
Rankings, Map and Saved sit in a bottom bar, and it can be added to the home screen. Wide screens
get every control inline and a sortable table. Saved mountains and preferences stay in the
browser; nothing is sent anywhere.

## Run it

Needs Node 23.6 or newer (the scripts are TypeScript run directly by Node).

```bash
npm install
npm run dev          # the app, with the committed data snapshot
npm test             # the snow engine, the forecast summary, sorting and filtering
npm run build        # typecheck and build into dist/
```

With the build served (`npx vite preview --port 4173`) and Chrome installed, `npm run check:ui`
drives the app on a wide screen and a phone and checks sorting, filters, saved mountains, the
detail screen and the map animations; `npm run shots` saves screenshots of every view.

## How the numbers are made

1. **Mountains.** `scripts/build-resorts.ts` takes every named, operating downhill ski area from
   [OpenSkiMap](https://openskimap.org) (elevations come from the runs and lifts mapped in
   OpenStreetMap) and keeps those with 300 m or more of vertical, plus any smaller one a pass
   covers. Pass rosters live in `data/passes/`; hand corrections in `data/overrides.json`.
2. **Models.** `scripts/ingest.ts` asks [Open-Meteo](https://open-meteo.com) for hourly
   precipitation and temperature from eight independent models (`src/lib/models.ts`) at each
   mountain's mid elevation, 3 days back and 15 days ahead.
3. **Snow at each height.** `src/lib/snow.ts` turns that into snowfall at any elevation:
   temperature is moved up or down the mountain at 6.5 °C per km, precipitation becomes snow
   below about +1 °C, and colder air makes deeper snow from the same water (the snow-to-liquid
   ratio runs from 5:1 near +2 °C to 17:1 near -15 °C). The models' own snowfall fields are not
   used: they describe a grid cell tens of kilometres wide at a fixed 7:1 ratio.
4. **Consensus.** `src/lib/forecast.ts` averages the models hour by hour, each for as long as it
   reaches, and sums the hours into windows. The range is the lowest and highest model among
   those covering the whole window: eight models for 3 days, six for 7, three for 14.
   Confidence is high when the middle half of the models sit within a band half as wide as the
   total, medium within a band as wide as the total, low beyond; 14 days never rates above medium.
5. **Measurements.** `scripts/ingest-obs.ts` pulls snow depth and measured snowfall from about
   12,900 official ground stations and matches each mountain to the nearest one within 10 km
   that stands between 200 m below its base and 300 m above its summit. Sources: NOAA NOHRSC
   station reports and direct USDA NRCS SNOTEL (United States), JMA AMeDAS (Japan), SLF (Switzerland),
   GeoSphere Austria, Météo-France's mountain observation network, the avalanche services of Tirol, South Tyrol and Trentino, and British Columbia's snow
   weather stations. Automated depth sensors fail in recognisable ways, so a deep reading is
   kept only if neighbouring stations support it. Where a station measured the last 24 or 72
   hours, that figure replaces the model estimate and is marked as measured. Each new source
   is one adapter function in that file.

The same engine runs in the browser for a mountain's detail view, on a fresh fetch, so its charts
are newer than the rankings snapshot and can differ from it slightly. In **Day by day**, the blue
row shows new snow depth and the green row shows liquid rain from 0.05 inches (1.27 mm) per day.
If no displayed day at the selected elevation reaches that threshold, the rain row disappears.
For each model we split the hourly
precipitation at the selected elevation before averaging and summing each local day. The rows
have separate scales. Wind is the strongest hourly 10 m wind in Open-Meteo's mid-mountain
best-match forecast, with the direction it blows **from** at that hour (not a gust or a slope
measurement). Wind is fetched only for the open forecast, independently of the snow models.
A dash means the forecast is unavailable, never dry weather, calm wind, or north.

## Checking yesterday’s forecast

**Accuracy** opens a shareable storm report card. Select a UTC ending date, region and base/mid/summit, then optionally one precise end time (e.g. 12:00 UTC for a 7 am EST report). Daily selection takes the 24-hour window ending closest to noon UTC per mountain and level, earlier on ties. These are checks of rolling forecasts, **not** a multi-day storm accumulation. Each build writes an index and one file per reporting day in `public/data/history/accuracy/`; only the selected day is fetched. Run `node scripts/check-accuracy-ui.ts` after building.

- The observation feed preserves additional 24-hour stations for grading without changing the nearest-station headline. Each plot maps to its nearest forecast elevation within 150 m. In the same band and exact window, use the closest elevation, then shortest distance, never the smallest error. A spread over both 2.54 cm and 25% of the largest report withholds all those readings from scores. Earlier snapshots cannot reveal reports that were never collected.
- Count a shared plot (source, station name and elevation) only once per selection and band, at the nearest qualifying mountain. All checks include dry days. The snow-events filter requires at least 2.54 cm forecast **or** reported, so false alarms and missed snow remain visible.
- Close means an absolute miss of at most 2.54 cm. Bias is the difference of summed forecasts and summed measurements divided by summed measurements (undefined at zero). Average miss is mean absolute error. No operator publication time, gridded analysis or snowpack change stands in for a measured 24-hour interval.

Open a mountain and choose **Snow history**. The archive keeps the first rankings snapshot recorded for each UTC issue date for 45 days, including the 3-, 7- and 14-day totals at the base, middle and summit. The timestamp belongs to the original snapshot, not the day you look it up. When one nearby station supplies an uninterrupted series of measured 24-hour snowfall covering the exact forecast window, the view shows the measured total and how much the prediction was high or low. A missing day, incompatible window or forecast first recorded too late is not a score.

The separate measurement log keeps 365 days of station and resort reports. It can check an individual station’s 24-hour snowfall against a forecast saved before that period began. An operator’s report timestamp does not prove when a snow board was cleared; those records can be shown without a forecast comparison. No sum of overlapping reports, snow-depth change, or missing reading counts as measured snowfall.

`npm run data:history` updates the working archive offline from the available snapshots (also run before `dev` and `build`). The initial `data/history-seed.json.gz` contains only public, dated snow data: the checked-in November reports and the snapshots retrieved December 10, 2026 from the site (December 9 forecast, station readings and resort reports). The December 9 rankings were first saved here **after** the forecast’s opening hour; they are shown, not scored. On Pages, subsequent builds restore a verified checkpoint before adding new issues and measurements. No extra global forecast request is needed. Run `node scripts/check-snow-history-ui.ts` and `node scripts/check-popup-ui.ts` after building for focused browser checks.

## The mountain itself

Each mountain has a second tab for the day on the hill:

- **Trail map.** `scripts/build-trails.ts` packs every tracked mountain's downhill runs and
  operating lifts from OpenSkiMap (OpenStreetMap) into `public/data/trails/<id>.json`: 80,000
  runs and 16,000 lifts, 11 MB in all, committed. The app draws them over shaded terrain
  (Mapzen terrain tiles on AWS Open Data), coloured by the difficulty convention of the region:
  green, blue, black and double black in North America; green, blue, red and black in Europe;
  green, red and black in Japan. A 3D button tilts the map onto real terrain.
- **Live lifts and trails.** Where the resort publishes a status feed that any website may read,
  the browser reads it when the mountain view opens and every five minutes while visible. Two feeds are read, both listed in
  `src/lib/status.ts`: Alterra's (mtnpowder.com; 16 North American resorts, with grooming, lift
  hours and the resort's own snow report) and Intermaps' (winter.intermaps.com; 85 mountains in
  Austria, Switzerland, Germany, Italy and France, including Ski Arlberg, Sölden, Kitzbühel,
  Ischgl, Davos, Verbier and Portes du Soleil). Mapped runs are matched to the report by sign
  number, then by name. Run colour always indicates difficulty. Where status is mapped,
  dashed runs and grey lifts are not confirmed open. Bear Valley uses its operator's public
  interactive lift and trail board inside the mountain view, without copying credentials;
  those statuses aren't joined to the map geometry. Its latest dated RSS bulletin is collected
  independently on each Pages refresh (`npm run data:bulletin`). News is not live status.
  Mountains without a connected source explicitly say status is unavailable.
- **Opening dates.** `data/openings/*.json` holds what each mountain has announced for the
  season (open since a day, a set opening day, a hoped-for one, no date yet, or not opening)
  in the source's own words, with the page that states it and the day it was read;
  `npm run data:openings` builds `public/data/openings.json` from them. The app shows the
  announcement, its source and that day: quotation marks only around words taken from the page,
  plain text for a summary. A date that comes from a ski guide (Skiresort.com, whose dates
  matched the operators' about three times in four) is called "expected" and says whose it is.
  A planned date that has passed is omitted from current status, never treated as "open". Only mountains with a
  page that states something are listed: 643 of the 1,752 on 17 November 2026.
- **On the mountain.** Summit temperature and wind chill, wind and gusts with a lift-hold
  warning, visibility, sunrise and sunset, hour by hour for a day and a half (Open-Meteo).
- **Avalanche danger** beyond the ski-area boundary, from avalanche.org (United States) and
  Avalanche Canada.
- **Getting there.** Directions, the resort's site, and its official trail maps on skimap.org.

To rebuild the trail maps: `npm run data:trailsource` (downloads about 1 GB), then
`npm run data:trails`.

## Powtracker Pro and the iPhone app

`src/lib/plan.ts` says what is free and what is Pro ($2.99 a month, 7-day trial), and why;
`node scripts/pricing-scenarios.ts` prints the comparison the split was chosen from. The paywall
is in force in the iPhone app and in a build made with `VITE_PAYWALL=on`. Opening the site with
`?paywall=on` previews the free plan in that tab; otherwise the site shows everything.

The iPhone app (`ios/`, made with Capacitor) is this site in a native shell. It reads its data
from powtracker.app, so a forecast refresh needs no app update. The subscription is bought and
verified on the device with StoreKit 2 (`ios/App/App/SubscriptionsPlugin.swift`, bridged in
`src/lib/store.ts`): no server and no accounts.

```bash
sh scripts/ios-sync.sh        # build with the paywall on and copy into the Xcode project
xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'generic/platform=iOS Simulator' build
node scripts/make-icons.ts    # the app icon and launch image, from public/icon.svg
node scripts/store-shots.ts   # App Store screenshots
```

`ios/store/listing.md` holds the App Store listing text and the subscription's settings.

On the website Pro is bought by card through Stripe Checkout. `pay/` holds three small
functions for Vercel (`checkout`, `claim`, `status`) that need `STRIPE_SECRET_KEY`,
`STRIPE_PRICE_ID` and `TOKEN_SECRET` in their environment. Building the site with
`VITE_PAY_URL` set to their address turns the paywall on and sells Pro there. There are no
accounts: the browser keeps a signed token that is re-checked against Stripe on each visit, and
a subscriber's "Pro link" carries it to another device. `node scripts/probe/web-checkout.ts`
runs the whole flow in a browser against a stand-in for Stripe.

Before Pro is sold, the data licences that are free only for non-commercial use have to be
settled: Open-Meteo needs its paid plan (set `OPEN_METEO_API_KEY`; the app must then stop
calling the free API from the device), and RainViewer's radar is for personal use, so it is
hidden wherever the paywall is on.

## Refreshing the data

```bash
npm run data:refresh             # forecast snapshot + station measurements, about 10 minutes
node scripts/ingest.ts --resume  # reuse the raw model output on disk; fetch only what is missing
npm run data:skiareas && npm run data:resorts   # rebuild the mountain list (then ingest --resume)
```

The free tier also allows 5,000 calls an hour, counted by clock hour and by network address. A
full refresh plus anything else in the same hour can exhaust it, and then every browser behind
that address (a phone on the same Wi-Fi) gets the snapshot fallback instead of live charts until
the hour turns. Use `--resume` rather than a second full run.

`.github/workflows/refresh.yml` does the refresh twice a day and publishes the site to GitHub
Pages, which serves it at powtracker.app: the domain is registered and has its DNS at Vercel
(address records for GitHub Pages, and `www` pointing at the github.io name), and is set as the
custom domain in the repository's Pages settings. On Open-Meteo's free tier (10,000 calls a day and 300,000 a month, non-commercial use
only) one refresh costs about 2.1 calls per mountain: about 3,600 for the 1,750 tracked. Set `OPEN_METEO_API_KEY` to use a paid plan: it lifts the limits,
allows commercial use, and makes tracking every ski area in OpenSkiMap (about 4,400) affordable.

## Cumulative storm map

On **Map → 3D storm**, tap a location, use the map center or enter `latitude, longitude`. Resort popups also open the forecast. A link like `#map=&storm=50,-123` works without a resort match. Playback starts at zero new accumulation for the first forecast interval and adds each hour from one model issue. **Storm max** follows the same point throughout playback: the highest total on the loaded mesh at the end of the selected forecast window. Load more hours for a longer window where available. **Hourly** shows individual intervals instead.

The viewer uses Open-Meteo spatial files, selecting regional grids where available, then ECMWF IFS or NOAA GFS. The displayed grid spacing is approximate. The 161 × 161 terrain mesh interpolates the model, not a separate forecast at each vertex. The surface exaggerates heights. Snowfall is estimated from snow water and temperature or, when snow water is unavailable, precipitation and temperature. Precipitation includes rain and snow as liquid water. Missing hours stop accumulation; blank regions have no estimate. Polar locations beyond the model grid use its nearest supported latitude, without Mapzen relief.

## Daily run reports

The Map tab shows dated named-run counts for participating US and Canadian ski areas. Open **Run reports · Today** to search by name or area and see the operator's wording. **Mountain and trails → Trails and lifts today** separates the two inventories and includes scheduled lift hours where available. The count includes entries marked Open with notes, identified separately. Partial and restricted openings, scheduled service and holds are not counted as open. Missing or stale reports are unknown, not closures. Research reviews can flag sources or ambiguous wording; only operator records supply operating status.

`npm run data:runs` builds `public/data/daily-runs.json` independently of snowfall history. The existing Pages publish workflow attempts it before building. It does not block a weather release on an operator outage. The map snapshot expires at each board's local midnight; mountain details can show a newer dated report where a matching browser feed is available.

## Known limits

- Elevations are only as good as the OpenStreetMap mapping. Linked areas often appear both
  combined and as their parts (Les Trois Vallées and Val Thorens).
- Models at 9 to 25 km cannot see a single ridge: totals are best read as a comparison between
  mountains and between models, and the 14-day column as a guide to the pattern.
- Station coverage depends on who reported within 72 hours and how close the station is in
  distance and elevation. SNOTEL and NOAA can carry the same station: their depths are never
  added together. Météo-France's open archive is updated daily, not in real time; its ground
  depth is not new snow. Where no suitable station reports, past snowfall remains a model estimate.
- Station measurements are not the resorts' own snow reports. Live lift and trail status is
  shown for about 100 mountains whose feed is open to other sites. The rest (Vail Resorts'
  mountains, Boyne, Powdr, most independents, Japan) publish theirs only on their own sites or
  through licensed data feeds: covering every mountain needs one of those feeds (OnTheSnow,
  SnoCountry, Skiresort.info), which is a paid agreement.
- Opening dates are announcements collected on one day; resorts move them with the weather.
- Trail maps are as complete as OpenStreetMap's mapping of each mountain. Live status is matched
  to mapped runs by number or name, so a run with no match is not marked as confirmed open.
- Pass rosters are a snapshot of each pass's own listing for the season named in the file, and
  record included days at the top tier only. See `data/passes/README.md`.

## Data and licences

Forecasts: Open-Meteo (CC BY 4.0), from ECMWF, NOAA, DWD, Environment Canada, JMA, the UK Met
Office and Météo-France. Mountains: OpenSkiMap and OpenStreetMap contributors (ODbL). Basemap:
OpenFreeMap, OpenMapTiles. Radar: RainViewer. Station measurements: NOAA National Operational
Hydrologic Remote Sensing Center; [USDA NRCS AWDB](https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui/index.html)
(hourly SNOTEL snow depth); [Météo-France's mountain observation archive](https://www.data.gouv.fr/datasets/archive-reseau-nivo-meteorologique/)
(Licence Ouverte 2.0, station observation times shown in the app); Japan Meteorological Agency; WSL Institute for Snow and
Avalanche Research SLF; GeoSphere Austria (CC BY 4.0); the avalanche warning services of Tirol,
South Tyrol and Trentino via avalanche.report (CC BY 4.0); Government of British Columbia (Open
Government Licence). Trail maps: OpenSkiMap, OpenStreetMap contributors (ODbL); terrain: Mapzen
terrain tiles, AWS Open Data. Live resort status: each resort, through Alterra Mountain
Company's and Intermaps' public feeds. Avalanche danger: avalanche.org and Avalanche Canada.
