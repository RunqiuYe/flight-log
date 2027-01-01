// Run from the project root with java -Xmx3g tools/BuildMap.java
// The optional directory argument points to previously downloaded NASA JPEGs.
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.awt.image.DataBufferByte;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.IIOImage;

class BuildMap {
    static final String NASA = "https://assets.science.nasa.gov/content/dam/science/esd/eo/images/";
    static final String NIGHT = "imagerecords/144000/144898/BlackMarble_2016_";
    static final String DAY = "bmng/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x21600x21600.";
    static final int WIDTH = 540, HEIGHT = 792;
    static final double POLE = Math.log(Math.tan(Math.PI / 4 + .8 * Math.PI / 4)) / .8;

    public static void main(String[] args) throws Exception {
        System.setProperty("java.awt.headless", "true");
        ImageIO.setUseCache(false);
        Path sources = Path.of(args.length == 0 ? "build/map-sources" : args[0]);
        Files.createDirectories(sources);
        Path output = Path.of("map-tiles.zip");
        Path temp = Files.createTempFile(output.toAbsolutePath().getParent(), "map-tiles-", ".part");
        try {
            try (var zip = new ZipOutputStream(new BufferedOutputStream(Files.newOutputStream(temp)))) {
                build(zip, sources, "night", NIGHT);
                build(zip, sources, "satellite", DAY);
            }
            Files.move(temp, output, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            System.out.println("Ready: " + output.toAbsolutePath());
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    static void build(ZipOutputStream zip, Path sources, String style, String prefix) throws Exception {
        for (int col = 0; col < 4; col++) {
            for (int row = 0; row < 2; row++) {
                String name = prefix + (char)('A' + col) + (row + 1) + ".jpg";
                Path source = sources.resolve(Path.of(name).getFileName());
                System.out.println("Processing " + source);
                if (!Files.exists(source)) {
                    Path part = source.resolveSibling(source.getFileName() + ".part");
                    int status = new ProcessBuilder("curl", "-fLsS", "--retry", "3", "-o",
                            part.toString(), NASA + name).inheritIO().start().waitFor();
                    if (status != 0) throw new IOException("Download failed for " + name);
                    Files.move(part, source);
                }
                writeRegion(zip, style, col, row, source);
            }
        }
    }

    // Process one 90-degree square at a time. Halving both axes between
    // levels averages the original samples without recompressing parent tiles.
    static void writeRegion(ZipOutputStream zip, String style, int col, int row, Path source) throws IOException {
        BufferedImage image = ImageIO.read(source.toFile());
        if (image == null || image.getWidth() != 21600 || image.getHeight() != 21600
                || image.getType() != BufferedImage.TYPE_3BYTE_BGR) {
            throw new IOException("Expected a 21600 x 21600 color JPEG: " + source);
        }
        var tile = new BufferedImage(WIDTH, HEIGHT, BufferedImage.TYPE_3BYTE_BGR);
        var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try {
            for (int level = 3; level >= 0; level--) {
                int count = 5 << level;
                for (int y = 0; y < count; y++) {
                    for (int x = 0; x < count; x++) {
                        project(image, tile, row, x, y);
                        String path = style + "/" + level + "/" + (col*count+x) + "/" + (row*count+y) + ".jpg";
                        put(zip, writer, tile, path);
                    }
                }
                if (level > 0) image = half(image);
            }
        } finally {
            writer.dispose();
        }
    }

    static BufferedImage half(BufferedImage src) {
        int side = src.getWidth() / 2;
        var result = new BufferedImage(side, side, BufferedImage.TYPE_3BYTE_BGR);
        var g = result.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        g.drawImage(src, 0, 0, side, side, null);
        g.dispose();
        return result;
    }

    // Invert the map's Miller projection at each pixel center. Only the
    // vertical axis changes. Interpolate between adjacent source scanlines.
    static void project(BufferedImage image, BufferedImage tile, int hemisphere, int x, int y) {
        int size = image.getWidth();
        int rows = size / WIDTH * HEIGHT;
        byte[] src = ((DataBufferByte)image.getRaster().getDataBuffer()).getData();
        byte[] dst = ((DataBufferByte)tile.getRaster().getDataBuffer()).getData();
        for (int line = 0; line < HEIGHT; line++) {
            double m = (1 - hemisphere - (y*HEIGHT + line + .5)/rows) * POLE;
            double latitude = Math.atan(Math.sinh(.8*m)) / .8;
            double sy = Math.clamp((1 - hemisphere - latitude*2/Math.PI)*size - .5, 0, size-1);
            int first = ((int)sy * size + x * WIDTH) * 3;
            int second = sy >= size-1 ? first : first + size*3;
            int weight = (int)Math.round((sy - (int)sy)*256);
            for (int i = 0; i < WIDTH*3; i++) {
                int a = src[first+i] & 255, b = src[second+i] & 255;
                dst[line*WIDTH*3+i] = (byte)((a*(256-weight) + b*weight + 128) >> 8);
            }
        }
    }

    static void put(ZipOutputStream zip, ImageWriter writer, BufferedImage tile, String path) throws IOException {
        var data = new ByteArrayOutputStream();
        try (var out = ImageIO.createImageOutputStream(data)) {
            writer.setOutput(out);
            var params = writer.getDefaultWriteParam();
            params.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            params.setCompressionQuality(.89f);
            writer.write(null, new IIOImage(tile, null, null), params);
        }
        // JPEG is already compressed. Allow direct reads from the archive.
        var entry = new ZipEntry(path);
        var crc = new CRC32();
        crc.update(data.toByteArray());
        entry.setMethod(ZipEntry.STORED);
        entry.setSize(data.size());
        entry.setCrc(crc.getValue());
        zip.putNextEntry(entry);
        data.writeTo(zip);
        zip.closeEntry();
    }
}
