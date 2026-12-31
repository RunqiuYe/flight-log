package flightlog;

import com.google.gson.JsonParseException;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import flightlog.FlightStore.Problem;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;

import static flightlog.FlightStore.JSON;

public final class Main {
    private static final Set<String> FILES = Set.of("/index.html", "/style.css", "/app.js", "/map.js",
            "/logo.svg", "/tickets.svg", "/geo/airports.json", "/geo/countries-50m.json", "/geo/relief.jpg",
            "/geo/blue-marble.jpg", "/geo/black-marble.jpg",
            "/vendor/d3.min.js", "/vendor/topojson-client.min.js", "/vendor/inter.woff2",
            "/vendor/airlines.json");
    private static final Map<String,String> TYPES = Map.of("html","text/html; charset=utf-8",
            "js","text/javascript; charset=utf-8", "css","text/css", "svg","image/svg+xml",
            "json","application/json", "jpg","image/jpeg", "woff2","font/woff2");

    public static void main(String[] args) throws Exception {
        var env = System.getenv();
        var db = Path.of(env.getOrDefault("FLIGHTLOG_DB", "data/flights.sqlite3")).toAbsolutePath();
        int port = Integer.parseInt(env.getOrDefault("FLIGHTLOG_PORT", "8765"));
        var server = start(db, port);
        System.out.println("Flightlog   http://127.0.0.1:" + server.getAddress().getPort());
        System.out.println("History     " + db);
        System.out.println("Press Ctrl+C to stop.");
    }

    static HttpServer start(Path db, int port) throws IOException, SQLException {
        var store = new FlightStore(db);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/", exchange -> {
            try (exchange) {
                try {
                    handle(exchange, store);
                } catch (Problem problem) {
                    sendJson(exchange, problem.status, Map.of("error", problem.getMessage()));
                } catch (JsonParseException error) {
                    sendJson(exchange, 400, Map.of("error", "Invalid flight data."));
                } catch (SQLException error) {
                    error.printStackTrace();
                    sendJson(exchange, 500, Map.of("error", "Cannot access the local database. Check disk space and permissions."));
                }
            }
        });
        server.start();
        return server;
    }

    private static void handle(HttpExchange ex, FlightStore store) throws IOException, SQLException {
        var headers = ex.getResponseHeaders();
        headers.set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'");
        headers.set("X-Content-Type-Options", "nosniff");
        headers.set("Cache-Control", "no-store");
        String host = ex.getRequestHeaders().getFirst("Host");
        int port = ex.getLocalAddress().getPort();
        if (!("127.0.0.1:" + port).equals(host) && !("localhost:" + port).equals(host))
            throw new Problem(403, "Local access only.");
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (origin != null && !origin.equals("http://" + host)) throw new Problem(403, "Invalid origin.");

        String path = ex.getRequestURI().getPath();
        String method = ex.getRequestMethod();
        if (path.equals("/")) path = "/index.html";
        if (method.equals("GET") && FILES.contains(path)) {
            headers.set("Content-Type", TYPES.get(path.substring(path.lastIndexOf('.') + 1)));
            if (path.startsWith("/geo/") || path.startsWith("/vendor/")) headers.set("Cache-Control", "private, max-age=3600");
            try (var input = Main.class.getResourceAsStream(path)) {
                if (input == null) throw new Problem(404, "Missing asset.");
                ex.sendResponseHeaders(200, 0);
                input.transferTo(ex.getResponseBody());
            }
            return;
        }
        if (!path.matches("/api/flights(?:/[1-9][0-9]{0,17})?")) throw new Problem(404, "Not found.");
        Long id = path.equals("/api/flights") ? null : Long.valueOf(path.substring(path.lastIndexOf('/') + 1));
        if (method.equals("GET") && id == null) {
            sendJson(ex, 200, store.list());
        } else if (method.equals("DELETE") && id != null) {
            store.delete(id);
            ex.sendResponseHeaders(204, -1);
        } else if ((method.equals("POST") && id == null) || (method.equals("PUT") && id != null)) {
            String type = ex.getRequestHeaders().getFirst("Content-Type");
            if (type == null || !type.split(";")[0].equalsIgnoreCase("application/json"))
                throw new Problem(415, "JSON required.");
            byte[] body = ex.getRequestBody().readNBytes(4097);
            if (body.length > 4096) throw new Problem(413, "Flight data too large.");
            var entry = JSON.fromJson(new String(body, StandardCharsets.UTF_8), FlightStore.Entry.class);
            sendJson(ex, id == null ? 201 : 200, store.save(id, entry));
        } else {
            throw new Problem(405, "Method not allowed.");
        }
    }

    private static void sendJson(HttpExchange ex, int status, Object value) throws IOException {
        byte[] body = JSON.toJson(value).getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.sendResponseHeaders(status, body.length);
        ex.getResponseBody().write(body);
    }
}
