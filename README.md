<div align="center">

<img src="public/icons/icon-192.png" width="88" alt="Voyamp icon" />

# Voyamp

**An EV road trip planner you drag into shape.** Formerly EV Planner. Pull the road, the stops or a charger, and the charging, prices, battery and arrival time follow.

Built by **Mohammad Youssef** · [github.com/mjyousse](https://github.com/mjyousse)

</div>

<p align="center"><img src="docs/screenshots/desktop.png" width="100%" alt="Los Angeles to Santa Fe on a computer" /></p>
<p align="center"><img src="docs/screenshots/phone.png" width="32%" alt="The same trip on a phone in dark mode" /></p>

## What it does

Pick a start and a destination and it plans the charging stops. Then change it with your hands:

- **Pull the road** on the map to drive through somewhere else. On a phone, hold the road for a moment first.
- **Drag a row** in the list to change the order of your stops. The sign shows how much longer or cheaper it gets while you hold it. The arrow keys work too.
- **Drag a place** on the map to move it, or **drag a charging sign** onto another charger to use that one.
- **Pull the end of a gold block** in the trip bar to charge longer or shorter there.
- **Undo and redo** anything.

It compares the cheapest and the fastest stops, picks among several roads, and adds one of its own that goes by the best chargers. It counts hills, the forecast for the hour you pass each place, real speeds, your car's charging curve and the price at that time of day. It marks toll roads, estimates what they cost from published rates, and says how much longer it takes to avoid them.

**Pick a charger speed**, from any to 350 kW and up, and every stop follows it. When no road can do that, it uses the closest speed that works and tells you. **Chargers on the way** lists every one along the road with its kW, plugs, price and stalls.

When you're done, scan a code to open the trip in Apple Maps, Google Maps or this planner on your phone.

## How it plans

1. **Road.** OSRM finds up to three roads. Valhalla takes over when you avoid tolls, highways or ferries, and finds the toll stretches.
2. **Conditions.** Terrain tiles give the hills and Open-Meteo the wind and temperature.
3. **Chargers.** Stations and prices come from the nightly [EV Price Feed](https://github.com/mjyousse/ev-price-feed), the same list the phone apps use. A trip that comes back the same way can use a charger both times.
4. **Stops.** A shortest path search over every charger and battery level finds the quickest plan, then the cheapest one that stays inside the extra time you allow.
5. **When it can't work,** it says how far the car gets, whether an adapter would open a way, or which limit it had to stretch.

It never stops at a Supercharger that only charges Teslas unless you drive one, and it keeps away from car dealers and single stalls when there's a better choice.

```
src/
  engine/     cars, charging curves, energy, prices and the planner. No network, no page.
  services/   roads, search, hills, weather, tolls, the station feed, and an offline stand-in for tests
  session.ts  runs a trip through all of it and remembers what it already looked up
  ui/         map, list, trip bar, search and dialogs
  app.ts      the page
tests/        the engine, whole trips on a real highway map, and the page itself
preview/      highways, cities and a saved charger list for tests and the private preview
```

## Develop

```bash
npm install
npm run dev               # local server
npm test                  # all tests, no network needed
npm run build             # the site, in dist/
npm run try               # the whole live planner as one script, in dist-single/
npm run preview:private   # a version that needs no network, in dist-preview/
```

A push to `main` runs the tests and puts the site on GitHub Pages. There are no keys in the page.

## Data

Roads: [OSRM](https://project-osrm.org/) and [Valhalla](https://github.com/valhalla/valhalla) on FOSSGIS servers · Street names and house numbers: [National Address Database](https://www.transportation.gov/gis/national-address-database) and state, county and city records, by way of [Overture Maps](https://docs.overturemaps.org/attribution) ([details](street-names/README.md)) · Addresses not on record there: [US Census Bureau Geocoder](https://geocoding.geo.census.gov/geocoder/) · Towns: [GeoNames](https://www.geonames.org/), CC BY 4.0 · Places: [Photon](https://photon.komoot.io/), and [Nominatim](https://nominatim.org/) when you press Enter · Cars: EPA ratings from [fueleconomy.gov](https://www.fueleconomy.gov/) and the [Alternative Fuels Data Center](https://afdc.energy.gov/), and matching ratings from [Natural Resources Canada](https://open.canada.ca/data/en/dataset/98f1a129-f628-4ce4-b24d-6f16bf24dd64) (contains information licensed under the [Open Government Licence, Canada](https://open.canada.ca/en/open-government-licence-canada)); a few 2026 and 2027 ones from sites that repeat the EPA figure, named with each car in src/data/cars.json · Weather: [Open-Meteo](https://open-meteo.com/), free for non-commercial use · Hills: [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) · Food nearby: [Overpass](https://overpass-api.de/) · Map: [OpenFreeMap](https://openfreemap.org/), [OpenStreetMap](https://www.openstreetmap.org/copyright) · Satellite pictures: [USGS The National Map](https://www.usgs.gov/programs/national-geospatial-program/national-map), map services and data available from U.S. Geological Survey, National Geospatial Program, public domain · Preview highways: [Natural Earth](https://www.naturalearthdata.com/) · Lettering: [Outfit](https://github.com/Outfitio/Outfit-Fonts), SIL Open Font License

These are free community services with fair use limits, about one road request a second, so it can be slow when they're busy. Toll estimates use 2026 rates for a car, listed in `src/engine/tolls.ts`. Real tolls vary by time of day, tag and direction. Battery use is worked out from published figures, not measured in your car. Keep a margin.

## License

[MIT](LICENSE) © 2026 Mohammad Youssef
