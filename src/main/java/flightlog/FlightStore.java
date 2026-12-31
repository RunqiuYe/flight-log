package flightlog;

import com.google.gson.Gson;

import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.*;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.*;

final class FlightStore {
    record Airport(int id, String code, String name, String city, String country, double lon, double lat) {}
    record Flight(long id, String number, String date, Airport from, Airport to) {}
    record Entry(String number, String date, int from, int to) {}
    static final Gson JSON = new Gson();

    static final class Problem extends RuntimeException {
        final int status;
        Problem(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private final String url;
    private final Map<Integer, Airport> airports = new HashMap<>();

    FlightStore(Path file) throws IOException, SQLException {
        Files.createDirectories(file.toAbsolutePath().getParent());
        url = "jdbc:sqlite:" + file.toAbsolutePath();
        try (var reader = new InputStreamReader(Objects.requireNonNull(
                getClass().getResourceAsStream("/geo/airports.json")), StandardCharsets.UTF_8)) {
            for (var airport : JSON.fromJson(reader, Airport[].class)) airports.put(airport.id, airport);
        }
        try (var db = open(); var stmt = db.createStatement()) {
            stmt.executeUpdate("""
                CREATE TABLE IF NOT EXISTS flights (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    number TEXT NOT NULL, date TEXT NOT NULL,
                    origin_id INTEGER NOT NULL, destination_id INTEGER NOT NULL,
                    origin TEXT NOT NULL, destination TEXT NOT NULL,
                    CHECK(origin_id != destination_id),
                    UNIQUE(number, date, origin_id, destination_id)
                )
                """);
        }
    }

    private Connection open() throws SQLException {
        return DriverManager.getConnection(url);
    }

    List<Flight> list() throws SQLException {
        var flights = new ArrayList<Flight>();
        try (var db = open(); var stmt = db.createStatement();
             var rows = stmt.executeQuery("SELECT * FROM flights ORDER BY date DESC, id DESC")) {
            while (rows.next()) {
                flights.add(new Flight(rows.getLong("id"), rows.getString("number"), rows.getString("date"),
                        JSON.fromJson(rows.getString("origin"), Airport.class),
                        JSON.fromJson(rows.getString("destination"), Airport.class)));
            }
        }
        return flights;
    }

    Flight save(Long id, Entry entry) throws SQLException {
        if (entry == null || entry.number == null) throw new Problem(400, "Enter a flight number.");
        String number = entry.number.toUpperCase(Locale.ROOT).replaceAll("[\\s-]", "");
        if (!number.matches("(?:[A-Z][A-Z0-9]|[0-9][A-Z]|[A-Z]{3})[0-9]{1,4}[A-Z]?"))
            throw new Problem(400, "Enter an airline code and flight number, such as UA 123.");
        if (entry.date == null || !entry.date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))
            throw new Problem(400, "Choose a departure date.");
        try {
            if (LocalDate.parse(entry.date).getYear() == 0) throw new Problem(400, "Invalid year.");
        } catch (DateTimeParseException error) {
            throw new Problem(400, "Choose a valid departure date.");
        }
        var from = airports.get(entry.from);
        var to = airports.get(entry.to);
        if (from == null || to == null) throw new Problem(400, "Select both airports from the directory.");
        if (from.id == to.id) throw new Problem(400, "Choose two different airports.");
        // Keep airport snapshots so a later directory update cannot move past routes.
        String sql = id == null ? """
            INSERT INTO flights (number,date,origin_id,destination_id,origin,destination)
            VALUES (?,?,?,?,?,?) RETURNING id
            """ : """
            UPDATE flights SET number=?,date=?,origin_id=?,destination_id=?,origin=?,destination=?
            WHERE id=? RETURNING id
            """;
        try (var db = open(); var stmt = db.prepareStatement(sql)) {
            stmt.setString(1, number);
            stmt.setString(2, entry.date);
            stmt.setInt(3, from.id);
            stmt.setInt(4, to.id);
            stmt.setString(5, JSON.toJson(from));
            stmt.setString(6, JSON.toJson(to));
            if (id != null) stmt.setLong(7, id);
            try (var result = stmt.executeQuery()) {
                if (!result.next()) throw new Problem(404, "Flight no longer exists. Refresh your history.");
                return new Flight(result.getLong(1), number, entry.date, from, to);
            }
        } catch (SQLException error) {
            if (error.getMessage().contains("SQLITE_CONSTRAINT_UNIQUE"))
                throw new Problem(409, "This flight is already in your history.");
            throw error;
        }
    }

    void delete(long id) throws SQLException {
        try (var db = open(); var stmt = db.prepareStatement("DELETE FROM flights WHERE id=?")) {
            stmt.setLong(1, id);
            if (stmt.executeUpdate() == 0) throw new Problem(404, "Flight no longer exists. Refresh your history.");
        }
    }
}
