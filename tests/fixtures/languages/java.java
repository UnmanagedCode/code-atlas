package com.acme.billing;

import java.util.List;
import static java.lang.Math.max;

@Entity
@Table(name = "stores")
public class Store extends BaseStore implements Repo, Closeable {
    private int a, b;
    public static final int LIMIT = 10;
    protected String name = "x  y";
    String text = """
        line one
          line two
        """;

    public Store() { init(); }

    /** Gets one. */
    @Override
    public int get(int id) {
        List<Integer> l = new ArrayList<>();
        // note
        return helper(id) + this.items.size() + Math.max(1, 2);
    }

    public int get(String key) { return key.length(); }

    void put(String key, Object v) {
        Runnable r = () -> run();
        Object o = new Object() { void anon() { } };
    }

    enum Color { RED, GREEN; int code() { return 1; } }

    interface Repo extends Cloneable, Comparable<Repo> {
        void save(String x);
        int MAX = 5;
    }

    record Pair(int x, int y) { Pair { check(x); } int sum() { return x + y; } }

    @interface Marker { String value(); }
}
