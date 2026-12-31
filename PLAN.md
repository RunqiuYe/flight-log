# Local flight history

## Agreed scope

A local web app with a Java backend, terminal launch, one flight per entry and both airports required. Online lookup and bulk import are deferred. See [README.md](README.md) for startup, use and backup.

## Design decisions

| Component | Choice | Reason |
| --- | --- | --- |
| Server | Java HTTP server bound to 127.0.0.1 | A single local process serves both the browser assets and flight API. |
| History | SQLite with a unique constraint per flight number, date and route | Each change commits to disk, and the same number and date may describe several different legs. |
| Airports | Bundled OurAirports directory | Local search by code, name or city. Saved records include airport snapshots so a directory update cannot move old routes. |
| Map | D3, Canvas, Natural Earth and TopoJSON | Offline map with selectable routes, airport markers and a wraparound view for Pacific flights. |

## Implementation and checks

1. Create or reopen the database. Validate flight numbers, dates and airport IDs on the server. Test persistence after restarting with a temporary database.
2. Add one flight at a time, with a route preview, duplicate detection and a repeat-entry option. Retain the form on validation failure.
3. Synchronize the map, chronological list and totals. Filter by year, text or route. Keep the local departure date unchanged across time zones.
4. Edit individual records and confirm deletions. Check that deleting one leg leaves the others intact.
5. Verify desktop and narrow screen layouts, transpacific arcs, and the overview for flights spanning multiple continents.

## Future lookup

If historical lookup is revisited, keep provider requests optional. Present undated routes as suggestions and ask for confirmation before saving. Never overwrite a manually chosen airport. The original provider survey found limited free historical coverage.
