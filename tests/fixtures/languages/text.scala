trait Greeter {
  def greet(name: String): String
}
class Store extends Greeter {
  val items = List(1, 2)
  def greet(name: String): String =
    s"hello $name"
  def count: Int =
    items.size
}
object Main {
  def main(args: Array[String]): Unit = println("x")
}
