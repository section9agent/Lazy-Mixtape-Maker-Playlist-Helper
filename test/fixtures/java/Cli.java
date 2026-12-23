package app.lazymixtapemaker.playlisthelper;
import java.io.*; import java.nio.file.*; import java.util.*;
// Test stand-in for the plugin's writePack: spec file -> writes "<out>.saving", replaces <out>.
public class Cli { public static void main(String[] a) throws Exception {
  List<String> l = Files.readAllLines(Paths.get(a[0]));
  File target = new File(l.get(0)); int time = Integer.parseInt(l.get(1)), date = Integer.parseInt(l.get(2)); long expect = Long.parseLong(l.get(3));
  long stopAt = Long.parseLong(l.get(4));
  List<PackFiles.Entry> es = new ArrayList<>();
  for (String s : l.subList(5, l.size())) { String[] p = s.split("\t"); es.add(new PackFiles.Entry(p[0], new File(p[1]), Long.parseLong(p[2]), Long.parseLong(p[3]))); }
  File saving = new File(target.getPath() + ".saving");
  try {
    long n = PackFiles.writeZip(saving, es, time, date, (d, t) -> { if (stopAt >= 0 && d >= stopAt) return false; return true; });
    if (expect >= 0 && n != expect) throw new IOException("size " + n + " != " + expect);
    PackFiles.replace(saving, target);
    System.out.println("OK\t" + n);
  } catch (Exception e) { saving.delete(); System.out.println("ERR\t" + e.getMessage()); }
}}
