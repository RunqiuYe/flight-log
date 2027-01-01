package flightlog;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static flightlog.FlightStore.*;
import static org.junit.jupiter.api.Assertions.*;

class FlightlogTest {
    private static final int JFK = 3622, LHR = 2434, PEK = 27188;
    private static final String DAY = "2024-02-29";
    private static final Entry ENTRY = new Entry("ba 117", DAY, LHR, JFK);
    private final HttpClient client = HttpClient.newHttpClient();
    private HttpServer server;
    @TempDir Path tmp;

    @BeforeEach
    void start() throws IOException, SQLException {
        server = Main.start(tmp.resolve("data/history.sqlite3"), 0, null);
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private HttpRequest.Builder request(String path) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.getAddress().getPort() + path));
    }

    private HttpResponse<String> send(HttpRequest.Builder builder) throws Exception {
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> save(Entry entry, Long id) throws Exception {
        return send(request("/api/flights" + (id == null ? "" : "/" + id))
                .header("Content-Type", "application/json")
                .method(id == null ? "POST" : "PUT", HttpRequest.BodyPublishers.ofString(JSON.toJson(entry))));
    }

    private Flight[] list() throws Exception {
        return JSON.fromJson(send(request("/api/flights")).body(), Flight[].class);
    }

    @Test
    void editAndDeleteSurviveRestart() throws Exception {
        assertEquals(0, list().length);
        var result = save(ENTRY, null);
        assertEquals(201, result.statusCode());
        var saved = JSON.fromJson(result.body(), Flight.class);
        assertEquals("BA117", saved.number());
        assertEquals("LHR", saved.from().code());
        assertEquals("JFK", saved.to().code());
        assertEquals(DAY, saved.date());
        assertEquals(409, save(new Entry("BA-117", DAY, LHR, JFK), null).statusCode());
        assertEquals(201, save(new Entry("BA117", DAY, JFK, PEK), null).statusCode());
        stop();
        start();
        assertEquals(2, list().length);
        assertEquals(saved, list()[1]);
        assertEquals(200, save(new Entry("3u1234", "2025-01-01", PEK, LHR), saved.id()).statusCode());
        assertEquals("3U1234", list()[0].number());
        var path = "/api/flights/" + saved.id();
        assertEquals(204, send(request(path).DELETE()).statusCode());
        assertEquals(404, send(request(path).DELETE()).statusCode());
        stop();
        start();
        assertEquals(1, list().length);
        assertEquals("PEK", list()[0].to().code());
    }

    @Test
    void rejectsIncompleteAndInvalidFlights() throws Exception {
        for (var invalid : new Entry[]{
                new Entry("",DAY,JFK,LHR),
                new Entry("AA",DAY,JFK,LHR),
                new Entry("BA117","2023-02-29",JFK,LHR),
                new Entry("BA117",DAY,0,LHR),
                new Entry("BA117",DAY,JFK,0),
                new Entry("BA117",DAY,JFK,JFK)}) {
            assertEquals(400, save(invalid,null).statusCode());
        }
        assertEquals(404, save(ENTRY, 123L).statusCode());
        assertEquals(0, list().length);
    }

    @Test
    void servesOnlyMapTilesFromTheOptionalArchive() throws Exception {
        var archive = tmp.resolve("map-tiles.zip");
        assertNull(Main.openTiles(archive));
        assertEquals("{\"available\":false}", send(request("/api/map-tiles")).body());
        assertEquals(404, send(request("/tiles/night/3/159/79.jpg")).statusCode());
        stop();
        byte[] contents = {4, 8, 15, 16};
        try (var zip = new ZipOutputStream(Files.newOutputStream(archive))) {
            for (var name : new String[]{"night/3/159/79.jpg", "satellite/0/0/0.jpg", "other/0/0/0.jpg"}) {
                zip.putNextEntry(new ZipEntry(name));
                zip.write(contents);
                zip.closeEntry();
            }
        }
        try (var tiles = Main.openTiles(archive)) {
            server = Main.start(tmp.resolve("data/history.sqlite3"), 0, tiles);
            assertEquals("{\"available\":true}", send(request("/api/map-tiles")).body());
            for (var name : new String[]{"night/3/159/79.jpg", "satellite/0/0/0.jpg"}) {
                var response = client.send(request("/tiles/" + name).build(), HttpResponse.BodyHandlers.ofByteArray());
                assertEquals(200, response.statusCode());
                assertEquals("image/jpeg", response.headers().firstValue("Content-Type").orElseThrow());
                assertArrayEquals(contents, response.body());
            }
            for (var path : new String[]{"/map-tiles.zip", "/tiles/other/0/0/0.jpg", "/tiles/night/0/0/0.jpg",
                    "/tiles/night/../data/history.sqlite3"}) {
                assertEquals(404, send(request(path)).statusCode(), path);
            }
        }
    }

    @Test
    void servesOfflineMapImages() throws Exception {
        for (var file : new String[]{"relief.jpg", "blue-marble.jpg", "black-marble.jpg"}) {
            var response = client.send(request("/geo/" + file).build(), HttpResponse.BodyHandlers.ofByteArray());
            assertEquals(200, response.statusCode(), file);
            assertEquals("image/jpeg", response.headers().firstValue("Content-Type").orElseThrow());
            assertTrue(response.body().length > 0, file);
        }
    }

    @Test
    void servesOnlyAppFilesAndLocalRequests() throws Exception {
        assertTrue(server.getAddress().getAddress().isLoopbackAddress());
        assertTrue(send(request("/")).body().contains("Flightlog"));
        var catalog = send(request("/vendor/airlines.json"));
        assertEquals(200, catalog.statusCode());
        var carriers = com.google.gson.JsonParser.parseString(catalog.body()).getAsJsonObject();
        assertEquals("UA", carriers.getAsJsonObject("icao").get("UAL").getAsString());
        assertTrue(carriers.getAsJsonObject("airlines").getAsJsonObject("F9")
                .get("png").getAsString().startsWith("iVBORw0KGgo"));
        assertEquals(404, send(request("/data/history.sqlite3")).statusCode());
        assertEquals(403, send(request("/api/flights").header("Origin","https://example.org")).statusCode());
        assertEquals(415, send(request("/api/flights").POST(HttpRequest.BodyPublishers.ofString("{}"))).statusCode());
    }
}
