using System;
using System.Collections.Generic;
using Alias = Acme.Util;

namespace Acme.Billing
{
    /// <summary>Docs.</summary>
    public class Store : BaseStore, IStore, IDisposable
    {
        private int a, b;
        public const int Limit = 10;
        public string Name { get; set; }
        public event EventHandler Changed;
        public static readonly string Tag = "x  y";

        public Store() { Init(); }
        ~Store() { }

        public int Get(int id)
        {
            int local = 1;
            int Helper(int x) { return x + 1; }
            return Helper(id) + Console.Count();
        }

        public int Get(string key) => key.Length;

        protected internal virtual void Put(string key, object v)
        {
            var s = new List<int>();
            this.items?.Add(1);
            Util.Run<int>(key);
        }

        public static Store operator +(Store x, Store y) { return x; }
        public int this[int i] { get { return i; } }
        public string Text = @"line one
  line two";

        public delegate void Callback(int x);
        public record Pair(int X, int Y);
        public record struct Pt(int X);

        private class Inner { public void Go() { } }
    }

    public interface IStore : IDisposable { void Put(string key); int Count { get; } }
    public struct Point : IEquatable<Point> { public int X; }
    public enum Color { Red, Green }
}
