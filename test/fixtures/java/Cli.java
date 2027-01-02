package app.lazymixtapemaker.playlisthelper;
import java.io.*; import java.nio.file.*; import java.util.*;
// Test stand-in for the plugin's writePack / commitParts / joinParts / tidyPacks (the same PackFiles calls).
//   Cli <spec>            spec file -> writes "<out>.saving", replaces <out> (line 5 "stage" keeps it as .saving)
//   Cli commit <p1> <p2>…  puts each "<p>.saving" in place as one step (note "<p1>.commit")
//   Cli roll <note>        finishes a commit that was cut short
//   Cli join <out> <path,offset,length>…  joins ranges into one file
// A spec entry line is "name \t path \t offset \t length", or "name \t SEG \t path,offset,length;path,offset,length".
public class Cli { public static void main(String[] a) throws Exception {
  if (a[0].equals("commit")) {
    List<File[]> m = new ArrayList<>();
    for (int i = 1; i < a.length; i++) m.add(new File[] { new File(a[i] + ".saving"), new File(a[i]) });
    try { PackFiles.commitAll(new File(a[1] + ".commit"), m); System.out.println("OK"); } catch (Exception e) { System.out.println("ERR\t" + e.getMessage()); }
    return;
  }
  if (a[0].equals("roll")) { PackFiles.rollForward(new File(a[1])); System.out.println("OK"); return; }
  if (a[0].equals("join")) {
    List<PackFiles.InputStreamSource> from = new ArrayList<>();
    for (int i = 2; i < a.length; i++) { String[] p = a[i].split(","); from.add(PackFiles.fileRange(new File(p[0]), Long.parseLong(p[1]), Long.parseLong(p[2]))); }
    long n = PackFiles.join(from, new File(a[1]), null, new long[] {0}, 0);
    System.out.println("OK\t" + n);
    return;
  }
  List<String> l = Files.readAllLines(Paths.get(a[0]));
  File target = new File(l.get(0)); int time = Integer.parseInt(l.get(1)), date = Integer.parseInt(l.get(2)); long expect = Long.parseLong(l.get(3));
  String[] head = l.get(4).split("\t");
  long stopAt = Long.parseLong(head[0]);
  boolean stage = head.length > 1 && head[1].equals("stage");
  List<PackFiles.Entry> es = new ArrayList<>();
  for (String s : l.subList(5, l.size())) {
    String[] p = s.split("\t");
    if (p[1].equals("SEG")) {
      List<PackFiles.Seg> segs = new ArrayList<>();
      for (String g : p[2].split(";")) { String[] q = g.split(","); segs.add(new PackFiles.Seg(new File(q[0]), Long.parseLong(q[1]), Long.parseLong(q[2]))); }
      es.add(new PackFiles.Entry(p[0], segs));
    } else es.add(new PackFiles.Entry(p[0], new File(p[1]), Long.parseLong(p[2]), Long.parseLong(p[3])));
  }
  File saving = new File(target.getPath() + ".saving");
  try {
    long n = PackFiles.writeZip(saving, es, time, date, (d, t) -> { if (stopAt >= 0 && d >= stopAt) return false; return true; });
    if (expect >= 0 && n != expect) throw new IOException("size " + n + " != " + expect);
    if (!stage) PackFiles.replace(saving, target);
    System.out.println("OK\t" + n);
  } catch (Exception e) { saving.delete(); System.out.println("ERR\t" + e.getMessage()); }
}}
