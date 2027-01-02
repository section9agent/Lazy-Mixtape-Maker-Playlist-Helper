package app.lazymixtapemaker.playlisthelper;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.zip.CRC32;

// The heavy file work of saving and opening a song pack, done in the app itself instead of its web page.
// Android slows a web page right down (or stops it) when the screen is off or another app is in front, and the
// page had to pass every byte through as text, so a big pack could take all night. This code runs on its own
// thread and reads and writes the files directly. Plain Java only, so it can be tested on a computer.
final class PackFiles {
    private PackFiles() {}

    // A range of a file on the phone.
    static final class Seg {
        final File file;
        final long offset;
        final long length;

        Seg(File file, long offset, long length) {
            this.file = file;
            this.offset = offset;
            this.length = length;
        }
    }

    // Where an entry of the pack comes from: a range of a file on the phone, or several one after another (a song
    // that sits in pieces in the parts of a pack saved earlier, 0.9.1).
    static final class Entry {
        final String name;
        final List<Seg> segs;
        final long length;

        Entry(String name, File file, long offset, long length) {
            this(name, java.util.Collections.singletonList(new Seg(file, offset, length)));
        }

        Entry(String name, List<Seg> segs) {
            this.name = name;
            this.segs = segs;
            long n = 0;
            for (Seg g : segs) n += g.length;
            this.length = n;
        }
    }

    interface Progress {
        // done and total in bytes; return false to stop.
        boolean at(long done, long total);
    }

    static final class Stopped extends IOException {
        Stopped() {
            super("Stopped before it was finished");
        }
    }

    static final long LIMIT = 0xffffffffL;
    private static final int BUF = 1024 * 1024;

    private static void le16(byte[] b, int at, int v) {
        b[at] = (byte) v;
        b[at + 1] = (byte) (v >>> 8);
    }

    private static void le32(byte[] b, int at, long v) {
        b[at] = (byte) v;
        b[at + 1] = (byte) (v >>> 8);
        b[at + 2] = (byte) (v >>> 16);
        b[at + 3] = (byte) (v >>> 24);
    }

    // Writes a zip with every entry stored as it is (no compression), exactly the way the web page's own pack
    // code lays it out (shared/songpack.js buildZip), so the page can work out where each song sits before the
    // pack exists. Each file is read once: its checksum is worked out while it's copied and written into its
    // header afterwards. Returns the pack's size.
    static long writeZip(File out, List<Entry> entries, int dosTime, int dosDate, Progress p) throws IOException {
        long total = 0;
        for (Entry e : entries) total += e.length;
        long done = 0;
        byte[] buf = new byte[BUF];
        long[] crcs = new long[entries.size()];
        long[] offsets = new long[entries.size()];
        byte[][] names = new byte[entries.size()][];
        File dir = out.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) {
            throw new IOException("Couldn't make the folder " + dir.getName());
        }
        try (RandomAccessFile f = new RandomAccessFile(out, "rw")) {
            f.setLength(0);
            long offset = 0;
            for (int i = 0; i < entries.size(); i++) {
                Entry e = entries.get(i);
                byte[] name = e.name.getBytes(StandardCharsets.UTF_8);
                names[i] = name;
                if (offset + 30 + name.length + e.length > LIMIT) {
                    throw new IOException("This part of the pack came out over 4 GB, which one zip file can't hold");
                }
                byte[] h = new byte[30 + name.length];
                le32(h, 0, 0x04034b50L);
                le16(h, 4, 20);
                le16(h, 6, 0x0800);
                le16(h, 8, 0);
                le16(h, 10, dosTime);
                le16(h, 12, dosDate);
                le32(h, 14, 0);              // the checksum, filled in once the file is copied
                le32(h, 18, e.length);
                le32(h, 22, e.length);
                le16(h, 26, name.length);
                le16(h, 28, 0);
                System.arraycopy(name, 0, h, 30, name.length);
                f.write(h);
                CRC32 crc = new CRC32();
                for (Seg g : e.segs) {
                    long left = g.length;
                    try (FileInputStream in = new FileInputStream(g.file)) {
                        in.getChannel().position(g.offset);
                        while (left > 0) {
                            int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                            if (n < 0) throw new IOException("ended early");
                            crc.update(buf, 0, n);
                            f.write(buf, 0, n);
                            left -= n;
                            done += n;
                            if (p != null && !p.at(done, total)) throw new Stopped();
                        }
                    } catch (Stopped s) {
                        throw s;
                    } catch (IOException x) {
                        throw new IOException("READ:" + e.name + ":" + x.getMessage());
                    }
                }
                crcs[i] = crc.getValue();
                offsets[i] = offset;
                long end = f.getFilePointer();
                f.seek(offset + 14);
                byte[] c = new byte[4];
                le32(c, 0, crcs[i]);
                f.write(c);
                f.seek(end);
                offset = end;
            }
            long cdStart = offset;
            for (int i = 0; i < entries.size(); i++) {
                Entry e = entries.get(i);
                byte[] name = names[i];
                byte[] c = new byte[46 + name.length];
                le32(c, 0, 0x02014b50L);
                le16(c, 4, 20);
                le16(c, 6, 20);
                le16(c, 8, 0x0800);
                le16(c, 10, 0);
                le16(c, 12, dosTime);
                le16(c, 14, dosDate);
                le32(c, 16, crcs[i]);
                le32(c, 20, e.length);
                le32(c, 24, e.length);
                le16(c, 28, name.length);
                le32(c, 42, offsets[i]);
                System.arraycopy(name, 0, c, 46, name.length);
                f.write(c);
            }
            long cdSize = f.getFilePointer() - cdStart;
            byte[] end = new byte[22];
            le32(end, 0, 0x06054b50L);
            le16(end, 8, entries.size());
            le16(end, 10, entries.size());
            le32(end, 12, cdSize);
            le32(end, 16, cdStart);
            f.write(end);
            f.getFD().sync();   // on the storage for real before it takes the old pack's place
            return f.getFilePointer();
        }
    }

    // Does this file end the way a finished pack does? (A pack cut short has no end record.)
    static boolean looksFinished(File f) {
        long n = f.length();
        if (n < 22) return false;
        try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
            r.seek(n - 22);
            byte[] b = new byte[22];
            r.readFully(b);
            if ((b[0] & 0xff) != 0x50 || (b[1] & 0xff) != 0x4b || b[2] != 5 || b[3] != 6) return false;
            long cdSize = (b[12] & 0xffL) | (b[13] & 0xffL) << 8 | (b[14] & 0xffL) << 16 | (b[15] & 0xffL) << 24;
            long cdOff = (b[16] & 0xffL) | (b[17] & 0xffL) << 8 | (b[18] & 0xffL) << 16 | (b[19] & 0xffL) << 24;
            return cdOff + cdSize + 22 == n;
        } catch (IOException e) {
            return false;
        }
    }

    // Puts the new file in the old one's place in one step, so there is never a moment with neither, or with half
    // a pack where the good one was. If the phone's storage won't replace a file in one step, the old one is kept
    // aside until the new one is in place.
    static void replace(File fresh, File target) throws IOException {
        if (fresh.renameTo(target)) return;
        if (!target.exists()) throw new IOException("Couldn't put the new pack in place");
        File aside = new File(target.getPath() + ".old");
        aside.delete();
        if (!target.renameTo(aside)) throw new IOException("Couldn't move the old pack aside");
        if (!fresh.renameTo(target)) {
            aside.renameTo(target);
            throw new IOException("Couldn't put the new pack in place");
        }
        aside.delete();
    }

    // Puts several finished files (the parts of a pack, each written as "<part>.saving") in place of the old ones as
    // one step that survives the app being closed part way: a note of what goes where is written first, and tidy()
    // finishes the job on the next start if it was cut short. Until the note exists, the old parts are untouched.
    static void commitAll(File note, List<File[]> moves) throws IOException {
        StringBuilder b = new StringBuilder();
        for (File[] m : moves) b.append(m[0].getPath()).append('\t').append(m[1].getPath()).append('\n');
        File tmp = new File(note.getPath() + ".tmp");
        try (java.io.FileOutputStream out = new java.io.FileOutputStream(tmp)) {
            out.write(b.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!tmp.renameTo(note)) {
            tmp.delete();
            throw new IOException("Couldn't start putting the pack's parts in place");
        }
        rollForward(note);
    }

    // Finishes what a commitAll note says: each fresh file takes its target's place (the old one moved aside first),
    // then the old ones go. Safe to run again after being cut off at any point.
    static void rollForward(File note) throws IOException {
        List<File[]> moves = new java.util.ArrayList<>();
        try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(new FileInputStream(note), StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) {
                int at = line.indexOf('\t');
                if (at > 0) moves.add(new File[] {new File(line.substring(0, at)), new File(line.substring(at + 1))});
            }
        }
        for (File[] m : moves) {
            File fresh = m[0];
            File target = m[1];
            if (!fresh.exists()) continue;   // already in place
            File aside = new File(target.getPath() + ".old");
            if (target.exists()) {
                aside.delete();
                if (!target.renameTo(aside)) throw new IOException("Couldn't move the old " + target.getName() + " aside");
            }
            if (!fresh.renameTo(target)) {
                aside.renameTo(target);
                throw new IOException("Couldn't put " + target.getName() + " in place");
            }
        }
        for (File[] m : moves) new File(m[1].getPath() + ".old").delete();
        note.delete();
    }

    // Copies ranges of files, one after another, into one file (first under a ".part" name).
    static long join(List<InputStreamSource> from, File to, Progress p, long[] done, long total) throws IOException {
        File dir = to.getParentFile();
        if (dir != null && !dir.isDirectory()) dir.mkdirs();
        File part = new File(to.getPath() + ".part");
        byte[] buf = new byte[BUF];
        long n = 0;
        try (OutputStream out = new java.io.FileOutputStream(part)) {
            for (InputStreamSource s : from) {
                try (InputStream in = s.open()) {
                    long left = s.length();
                    while (left > 0) {
                        int r = in.read(buf, 0, (int) Math.min(buf.length, left));
                        if (r < 0) throw new IOException("The file ended early");
                        out.write(buf, 0, r);
                        n += r;
                        left -= r;
                        done[0] += r;
                        if (p != null && !p.at(done[0], total)) throw new Stopped();
                    }
                }
            }
        } catch (IOException e) {
            part.delete();
            throw e;
        }
        to.delete();
        if (!part.renameTo(to)) {
            part.delete();
            throw new IOException("Couldn't finish the copy");
        }
        return n;
    }

    // A range of something to read: opened positioned at its start.
    interface InputStreamSource {
        InputStream open() throws IOException;
        long length();
    }

    static InputStreamSource fileRange(File f, long offset, long length) {
        return new InputStreamSource() {
            public InputStream open() throws IOException {
                FileInputStream in = new FileInputStream(f);
                in.getChannel().position(offset);
                return in;
            }
            public long length() {
                return length;
            }
        };
    }

    // Copies one stream to a file (first under a ".part" name, so a copy cut short never looks finished).
    static long copy(InputStream in, File to, long expected, Progress p, long[] done, long total) throws IOException {
        File dir = to.getParentFile();
        if (dir != null && !dir.isDirectory()) dir.mkdirs();
        File part = new File(to.getPath() + ".part");
        byte[] buf = new byte[BUF];
        long n = 0;
        try (OutputStream out = new java.io.FileOutputStream(part)) {
            long left = expected < 0 ? Long.MAX_VALUE : expected;
            while (left > 0) {
                int r = in.read(buf, 0, (int) Math.min(buf.length, left));
                if (r < 0) break;
                out.write(buf, 0, r);
                n += r;
                left -= r;
                done[0] += r;
                if (p != null && !p.at(done[0], total)) throw new Stopped();
            }
        } catch (IOException e) {
            part.delete();
            throw e;
        }
        if (expected >= 0 && n != expected) {
            part.delete();
            throw new IOException("The file ended early (" + n + " of " + expected + " bytes)");
        }
        to.delete();
        if (!part.renameTo(to)) {
            part.delete();
            throw new IOException("Couldn't finish the copy");
        }
        return n;
    }

    // Skips forward in a stream (some streams skip less than asked).
    static void skipFully(InputStream in, long n) throws IOException {
        while (n > 0) {
            long s = in.skip(n);
            if (s <= 0) {
                if (in.read() < 0) throw new IOException("The file ended early");
                s = 1;
            }
            n -= s;
        }
    }
}
