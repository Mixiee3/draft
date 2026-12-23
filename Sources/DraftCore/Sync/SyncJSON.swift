import Foundation

/// JSON text exactly as the Linux and Windows app writes it (`encodeJSON` in desktop/src/core/json.js). A version of a
/// note is named by the hash of this text, so both apps must give the same bytes for the same value.
public enum SyncJSON {
    public struct ParseError: LocalizedError {
        let at: Int
        public var errorDescription: String? { "Unreadable JSON at byte \(at)" }
    }

    public static func text(_ value: JSONValue) -> String {
        var out: [UInt8] = []
        write(value, to: &out)
        return String(decoding: out, as: UTF8.self)
    }

    public static func parse(_ data: Data) throws -> JSONValue {
        try [UInt8](data).withUnsafeBufferPointer { bytes in
            var p = Parser(bytes: bytes)
            return try p.document()
        }
    }

    /// Equal text. Swift's own `==` takes "é" and "e" with an accent for the same; the other app does not.
    public static func same(_ a: JSONValue?, _ b: JSONValue?) -> Bool {
        switch (a, b) {
        case (nil, nil), (.null?, .null?): return true
        case let (.bool(x)?, .bool(y)?): return x == y
        case let (.number(x)?, .number(y)?): return x == y
        case let (.string(x)?, .string(y)?): return x.utf8.elementsEqual(y.utf8)
        case let (.array(x)?, .array(y)?): return x.count == y.count && zip(x, y).allSatisfy { same($0, $1) }
        case let (.object(x)?, .object(y)?): return x.count == y.count && x.allSatisfy { k, v in y[k].map { same(v, $0) } ?? false }
        default: return false
        }
    }

    // MARK: Writing

    private static func write(_ value: JSONValue, to out: inout [UInt8]) {
        switch value {
        case .null: out += "null".utf8
        case .bool(let b): out += (b ? "true" : "false").utf8
        case .number(let n): out += number(n).utf8
        case .string(let s): write(s, to: &out)
        case .array(let a):
            out.append(UInt8(ascii: "["))
            for (i, v) in a.enumerated() { if i > 0 { out.append(UInt8(ascii: ",")) }; write(v, to: &out) }
            out.append(UInt8(ascii: "]"))
        case .object(let o):
            out.append(UInt8(ascii: "{"))
            for (i, k) in sorted(o.keys).enumerated() {
                if i > 0 { out.append(UInt8(ascii: ",")) }
                write(k, to: &out)
                out.append(UInt8(ascii: ":"))
                write(o[k] ?? .null, to: &out)
            }
            out.append(UInt8(ascii: "}"))
        }
    }

    /// The order of a JavaScript object with sorted keys: small whole numbers first, then the rest by UTF-16 unit.
    static func sorted<S: Sequence>(_ keys: S) -> [String] where S.Element == String {
        var numbers: [(UInt32, String)] = [], words: [String] = []
        for k in keys { if let n = arrayIndex(k) { numbers.append((n, k)) } else { words.append(k) } }
        return numbers.sorted { $0.0 < $1.0 }.map(\.1) + words.sorted(by: before)
    }
    static func before(_ a: String, _ b: String) -> Bool { a.utf16.lexicographicallyPrecedes(b.utf16) }
    private static func arrayIndex(_ key: String) -> UInt32? {
        let u = key.utf8
        guard let first = u.first, u.count <= 10, u.allSatisfy({ $0 >= 48 && $0 <= 57 }), first != 48 || u.count == 1 else { return nil }
        guard let n = UInt32(key), n != UInt32.max else { return nil }
        return n
    }

    private static let hexDigits = Array("0123456789abcdef".utf8)
    private static func write(_ s: String, to out: inout [UInt8]) {
        out.append(UInt8(ascii: "\""))
        for b in s.utf8 {
            switch b {
            case UInt8(ascii: "\""): out += [92, 34]
            case 92: out += [92, 92]
            case 8: out += [92, UInt8(ascii: "b")]
            case 9: out += [92, UInt8(ascii: "t")]
            case 10: out += [92, UInt8(ascii: "n")]
            case 12: out += [92, UInt8(ascii: "f")]
            case 13: out += [92, UInt8(ascii: "r")]
            case 0..<32: out += [92, UInt8(ascii: "u"), 48, 48, hexDigits[Int(b >> 4)], hexDigits[Int(b & 15)]]
            default: out.append(b)
            }
        }
        out.append(UInt8(ascii: "\""))
    }

    /// Shortest digits that give the number back, laid out as JavaScript does.
    static func number(_ n: Double) -> String {
        guard n.isFinite else { return "null" }
        if n == 0 { return "0" }
        if n.rounded() == n, abs(n) < 1e15 { return String(Int64(n)) }
        let parts = "\(abs(n))".split(separator: "e"), mantissa = parts[0].split(separator: ".", omittingEmptySubsequences: false)
        let fraction = mantissa.count > 1 ? mantissa[1] : ""
        var digits = Array((mantissa[0] + fraction).utf8)
        var point = mantissa[0].count + (parts.count > 1 ? Int(parts[1]) ?? 0 : 0) // where the decimal point stands in `digits`
        while digits.count > 1, digits.first == 48 { digits.removeFirst(); point -= 1 }
        while digits.count > 1, digits.last == 48 { digits.removeLast() }
        let d = String(decoding: digits, as: UTF8.self), sign = n < 0 ? "-" : ""
        if digits.count <= point, point <= 21 { return "\(sign)\(d)" + String(repeating: "0", count: point - digits.count) }
        if point > 0, point <= 21 { return "\(sign)\(d.prefix(point)).\(d.dropFirst(point))" }
        if point > -6, point <= 0 { return "\(sign)0.\(String(repeating: "0", count: -point))\(d)" }
        let e = point - 1, rest = digits.count > 1 ? ".\(d.dropFirst())" : ""
        return "\(sign)\(d.prefix(1))\(rest)e\(e < 0 ? "-" : "+")\(abs(e))"
    }

    // MARK: Reading

    /// Exact for numbers, which JSONSerialization may round, and strict about everything else.
    private struct Parser {
        let bytes: UnsafeBufferPointer<UInt8>
        var at = 0
        static let deepest = 512

        init(bytes: UnsafeBufferPointer<UInt8>) { self.bytes = bytes }

        func failed() -> ParseError { ParseError(at: at) }
        var peek: UInt8? { at < bytes.count ? bytes[at] : nil }
        mutating func space() { while let c = peek, c == 32 || c == 10 || c == 13 || c == 9 { at += 1 } }
        mutating func take(_ c: UInt8) throws { guard peek == c else { throw failed() }; at += 1 }
        mutating func word(_ w: StaticString, _ v: JSONValue) throws -> JSONValue {
            for i in 0..<w.utf8CodeUnitCount { try take(w.utf8Start[i]) }
            return v
        }

        mutating func document() throws -> JSONValue {
            let v = try value(0)
            space()
            guard at == bytes.count else { throw failed() }
            return v
        }

        mutating func value(_ depth: Int) throws -> JSONValue {
            guard depth < Self.deepest else { throw failed() }
            space()
            switch peek {
            case UInt8(ascii: "{"): return try object(depth)
            case UInt8(ascii: "["): return try array(depth)
            case UInt8(ascii: "\""): return .string(try string())
            case UInt8(ascii: "t"): return try word("true", .bool(true))
            case UInt8(ascii: "f"): return try word("false", .bool(false))
            case UInt8(ascii: "n"): return try word("null", .null)
            default: return try number()
            }
        }

        mutating func object(_ depth: Int) throws -> JSONValue {
            at += 1
            var out: [String: JSONValue] = [:]
            space()
            if peek == UInt8(ascii: "}") { at += 1; return .object(out) }
            while true {
                space()
                let key = try string()
                space()
                try take(UInt8(ascii: ":"))
                out[key] = try value(depth + 1)
                space()
                if peek == UInt8(ascii: ",") { at += 1; continue }
                try take(UInt8(ascii: "}"))
                return .object(out)
            }
        }

        mutating func array(_ depth: Int) throws -> JSONValue {
            at += 1
            var out: [JSONValue] = []
            space()
            if peek == UInt8(ascii: "]") { at += 1; return .array(out) }
            while true {
                out.append(try value(depth + 1))
                space()
                if peek == UInt8(ascii: ",") { at += 1; continue }
                try take(UInt8(ascii: "]"))
                return .array(out)
            }
        }

        mutating func digits() throws {
            let start = at
            while let c = peek, c >= 48, c <= 57 { at += 1 }
            if at == start { throw failed() }
        }
        mutating func number() throws -> JSONValue {
            let start = at
            if peek == UInt8(ascii: "-") { at += 1 }
            if peek == 48 { at += 1 } else { try digits() }
            if peek == UInt8(ascii: ".") { at += 1; try digits() }
            if peek == UInt8(ascii: "e") || peek == UInt8(ascii: "E") {
                at += 1
                if peek == UInt8(ascii: "+") || peek == UInt8(ascii: "-") { at += 1 }
                try digits()
            }
            guard let n = Double(String(decoding: bytes[start..<at], as: UTF8.self)) else { throw failed() }
            return .number(n)
        }

        mutating func string() throws -> String {
            try take(UInt8(ascii: "\""))
            var out: [UInt8] = [], from = at
            while let c = peek {
                if c == UInt8(ascii: "\"") {
                    let rest = bytes[from..<at]
                    at += 1
                    if out.isEmpty { return String(decoding: rest, as: UTF8.self) }
                    out += rest
                    return String(decoding: out, as: UTF8.self)
                }
                guard c >= 32 else { throw failed() }
                guard c == 92 else { at += 1; continue }
                out += bytes[from..<at]
                at += 1
                try escape(&out)
                from = at
            }
            throw failed()
        }

        mutating func escape(_ out: inout [UInt8]) throws {
            guard let c = peek else { throw failed() }
            at += 1
            switch c {
            case UInt8(ascii: "\""), 92, UInt8(ascii: "/"): out.append(c)
            case UInt8(ascii: "b"): out.append(8)
            case UInt8(ascii: "f"): out.append(12)
            case UInt8(ascii: "n"): out.append(10)
            case UInt8(ascii: "r"): out.append(13)
            case UInt8(ascii: "t"): out.append(9)
            case UInt8(ascii: "u"):
                let c = try scalar()
                out += String(c).utf8
            default: throw failed()
            }
        }
        mutating func hex4() throws -> UInt32 {
            guard at + 4 <= bytes.count, bytes[at] != UInt8(ascii: "+"), bytes[at] != UInt8(ascii: "-"), let n = UInt32(String(decoding: bytes[at..<at + 4], as: UTF8.self), radix: 16) else { throw failed() }
            at += 4
            return n
        }
        /// Half of a pair alone is no character; it becomes the replacement character.
        mutating func scalar() throws -> Character {
            let high = try hex4()
            if (0xD800..<0xDC00).contains(high), at + 1 < bytes.count, bytes[at] == 92, bytes[at + 1] == UInt8(ascii: "u") {
                let back = at
                at += 2
                let low = try hex4()
                if (0xDC00..<0xE000).contains(low), let s = Unicode.Scalar(0x10000 + (high - 0xD800) << 10 + (low - 0xDC00)) { return Character(s) }
                at = back
            }
            return Character(Unicode.Scalar(high) ?? "\u{FFFD}")
        }
    }
}
