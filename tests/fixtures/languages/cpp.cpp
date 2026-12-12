#include <vector>
#include "store.h"
using namespace std;

namespace acme::billing {

class Store : public Base, private Mixin {
public:
    Store();
    ~Store();
    int get(int id);
    int count;
    int a, b;
    static const int Limit = 10;
    void inl(int x) { helper(x); this->items.push_back(1); util::run(x); }
    bool operator==(const Store& o) const { return true; }
private:
    int secret;
    void hidden() {}
};

struct Point { int x; int y; };
union Bits { int i; float f; };
enum class Color { Red, Green };

template <typename T>
class Box {
public:
    T value;
    T take() { return value; }
};

template <typename T>
T maxOf(T a, T b) { return a > b ? a : b; }

int Store::get(int id) {
    const char* s = R"(line one
  line two)";
    auto p = new Point();
    return id + count + std::max(1, 2);
}

Store::Store() : count(0) {}
Store::~Store() {}

int *ptr(int *p) { return p; }
int& ref(int& r) { return r; }

typedef unsigned int uint;
using Id = int;

namespace {
void anon() {}
}

int free_fn(int a) { return a; }

}

namespace other { class Store { }; }
