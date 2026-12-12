import Foundation

public struct Point
{
    var x: Int
    func dist() -> Int
    {
        let d = x * x
        return d
    }
}

extension Point {
    func double() -> Int { return x * 2 }
}

protocol Shape {
    func area() -> Double
}
