package acme

import acme.util.Helper

@Entity
class Store(val name: String) : Base() {
    private val count = 0
    var label: String = "x { y"

    fun get(id: Int): Int {
        val local = 1   // a { brace in a comment
        val text = "brace } in string"
        fun inner() { }
        return id + local
    }

    fun get(key: String) = key.length

    companion object Factory {
        fun create() = Store("x")
    }
}

fun String.shout(): String =
    this.uppercase() + "!"

enum class Color { RED, GREEN }
interface Repo {
    fun save(x: Int)
}
typealias Id = Int
object Registry
