# Flightlog

A personal flight history with a local Java server, SQLite storage and a 2D world map. The app starts with an empty history. The screenshot uses fictional test records.

![Flightlog history with airline logos, cities and airport codes](docs/sample.png)

## Start from Terminal

From this project directory, run

```sh
gradle run
```

Open [Flightlog](http://127.0.0.1:8765) and keep the terminal open while using the app. Stop with **Ctrl+C**. Use the same command next time to load your saved flights.

This project uses JDK 21+ and Gradle. It was tested on this Mac with JDK 25 and Gradle 9.7.1. The initial build fetches Java dependencies from Maven Central. Those dependencies are already cached on this Mac. Use `gradle --offline run` to launch without network access. The browser only connects to the local server.

## Log a flight

1. Click **Add flight**. Enter a flight number such as `UA 123` and its local departure date.
2. Enter the departure and arrival airports. Type an IATA or ICAO code, city or airport name. Pick a suggestion or use the arrow keys and Enter. You can also select airport markers on the map.
3. Review the route and press **Save flight**. Choose **Add another after saving** to keep the date and start a fresh entry immediately.

Each flight represents one leg. Enter a connecting itinerary as separate flights. Duplicate checks use the flight number, date and both airports. This version supports manual entry without online lookup or bulk file import.

## Explore and correct your history

- Select a flight to focus its route. Select it again for the overview. [Repeat and return flights](docs/repeated-flights.png) share one line. Hover over a shared line to see its flight count. Click it to list the matching trips in both directions.
- Search and filter by departure year. The totals follow the current filters. Click the distance total to switch between miles and kilometers. Lines and distances represent great-circle estimates.
- Right-click a flight to edit it or delete it after confirmation. On a Mac you can also Control-click. With a keyboard, focus a row and press Shift+F10. On a touch screen, press and hold a row.
- The logo comes from the airline code in the flight number. An unknown logo falls back to the code. Hover over a route in the list to see both full airport names.
- Drag the map to pan. Use the wheel or zoom buttons, then the fit control to return to the routes.
- Open [Map layers](docs/map-styles.png) in the upper right to choose **Light**, **Dark**, **Satellite** or **Night**. Night is the default. Flightlog remembers your last choice in this browser. Switching styles keeps the current view and flight selection.
- All four styles work offline. **Major airports** shows nearby large airports with scheduled service. Turn it off to see just your flight stops and any airport you select in search. Smaller airports are searchable at every zoom level.
- Use the same menu to toggle map labels. Light and Dark also have optional terrain shading.
- Zoom in on [Night](docs/night-zoom.png) or [Satellite](docs/satellite-zoom.png) for more detail. The map loads sharper tiles automatically. Search for an airport, then use the zoom buttons or the + and − keys to keep it in view. The wheel zooms around the pointer.

## Offline map detail

The Java server reads `map-tiles.zip` directly from the project root. Keep it zipped. The startup message shows `High (offline)` when the archive is available. The bundled overview images work on their own and fill in while tiles load.

The archive takes about 826 MiB and is excluded from Git and the Gradle build. When moving to another Mac, copy it alongside `build.gradle`. You can also recreate it from the project root with JDK 21+ and curl.

```sh
java -Xmx3g tools/BuildMap.java
```

This one-time step downloads about 639 MiB of NASA images to `build/map-sources/` and generates four zoom levels per style. Allow about 2 GiB of free disk space. To reuse downloaded JPEGs, pass their directory as the final argument. Restart Flightlog after installing or replacing the archive. Normal launches need no network connection.

## Storage and backup

The default history file is `data/flights.sqlite3` in this project. Browser storage and the build directory do not contain your working history. To make a backup, stop the server and copy the SQLite file somewhere safe. To restore, stop the server, preserve a copy of the current database, and put the backup at the same path. Restart Flightlog.

For a different port or database, set `FLIGHTLOG_PORT` or `FLIGHTLOG_DB` when starting the app. For example, `FLIGHTLOG_PORT=9001 gradle run` uses port 9001.

## Development

Run `gradle test` to exercise the API, including restarts against temporary databases. Run `node --test tests/*.test.mjs` with Node 22.12+ to check map geometry, selection and tile loading. Run `gradle installDist` to build the terminal launcher at `build/install/flightlog/bin/flightlog`. Start it from the project root for the default database location.

- Java source and tests live under `src/`. Static browser assets live under `static/`.
- The airport index is derived from the public-domain [OurAirports directory](https://ourairports.com/data/). To rebuild the bundled index from an updated CSV, run `node tools/airports.cjs /path/to/airports.csv`. Node is optional for development.
- The offline [airline logo collection](https://github.com/spydogenesis/airlines-logo/tree/8c5f1ae3d25538bd1b649a7ad85b902528c612b6) uses the square icons from `200x200_v2`. Logos belong to their respective airlines and are used for identification. Run `node tools/airlines.cjs /path/to/airlines-logo` with the extracted collection to regenerate the catalog.
- The map uses [Natural Earth shaded relief](https://www.naturalearthdata.com/downloads/50m-raster-data/50m-shaded-relief/) and [world-atlas country boundaries](https://github.com/topojson/world-atlas). D3, TopoJSON and Inter are bundled locally. Their license files are in `static/vendor/`.
- Satellite uses NASA Earth Observatory’s [Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/) with topography and bathymetry (July 2004). Night uses [Black Marble](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/) (2016). Both are static global mosaics. The highest zoom level uses NASA’s 500-meter imagery, suitable for city and regional views.
