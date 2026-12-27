// Clock and resampling core. No audio hardware, no network: `--self-test` exercises it.
import Foundation

let streamRate = 44_100.0   // what OwnTone reads from its pipe

/// Stereo ring addressed by absolute frame number.
struct Ring {
    let size: Int
    private var data: [Float]
    private(set) var end: Int64 = 0
    init(frames: Int) { size = frames; data = [Float](repeating: 0, count: frames * 2) }
    mutating func append(_ l: Float, _ r: Float) {
        let i = Int(end % Int64(size)) * 2
        data[i] = l; data[i + 1] = r; end += 1
    }
    @inline(__always) func at(_ n: Int64) -> (Float, Float) {
        guard n >= 0, n < end, n > end - Int64(size) else { return (0, 0) }
        let i = Int(n % Int64(size)) * 2
        return (data[i], data[i + 1])
    }
}

/// Windowed-sinc interpolation at a fractional position.
struct Sinc {
    static let half = 16, phases = 512
    let table: [Float]
    init(cutoff: Double) {
        var t = [Float](repeating: 0, count: (Sinc.phases + 1) * Sinc.half * 2)
        for p in 0...Sinc.phases {
            var sum = 0.0, row = [Double]()
            for k in 0..<(Sinc.half * 2) {
                let x = Double(k - Sinc.half + 1) - Double(p) / Double(Sinc.phases)
                let s = x == 0 ? cutoff : sin(.pi * x * cutoff) / (.pi * x)
                let w = abs(x) >= Double(Sinc.half) ? 0 : 0.42 + 0.5 * cos(.pi * x / Double(Sinc.half)) + 0.08 * cos(2 * .pi * x / Double(Sinc.half))
                row.append(s * w); sum += s * w
            }
            for k in 0..<row.count { t[p * Sinc.half * 2 + k] = Float(row[k] / sum) }
        }
        table = t
    }
    @inline(__always) func read(_ ring: Ring, _ pos: Double) -> (Float, Float) {
        let base = pos.rounded(.down), scaled = (pos - base) * Double(Sinc.phases)
        let p = min(Int(scaled), Sinc.phases - 1), f = Float(scaled - Double(p)), n = Int64(base), w = Sinc.half * 2
        var l: Float = 0, r: Float = 0
        for k in 0..<w {
            let c = table[p * w + k] * (1 - f) + table[(p + 1) * w + k] * f
            let s = ring.at(n + Int64(k - Sinc.half + 1))
            l += c * s.0; r += c * s.1
        }
        return (l, r)
    }
}

/// Turns captured audio, which runs on the sound device's clock, into a 44.1 kHz stream that runs
/// on the Mac's monotonic clock. OwnTone plays on that clock too, so the delay never drifts.
struct Streamer {
    static let lead = 0.06          // seconds of capture kept in hand
    private(set) var capture = Ring(frames: 1 << 17)
    private(set) var stream = Ring(frames: 1 << 20)   // about 23 s, for the delayed Mac playback
    private(set) var start: Double?
    private(set) var silent = 0.0
    private var last = 0.0, owed = 0.0
    private var captureRate = 48_000.0, sinc = Sinc(cutoff: 0.9), pos = 0.0, smooth = 0.0, starved = true
    private var lastLoud = -1.0
    static let floor: Float = 0.00002

    mutating func setRate(_ rate: Double) {
        guard rate != captureRate || start == nil else { return }
        captureRate = rate; sinc = Sinc(cutoff: min(1, streamRate / rate) * 0.95); capture = Ring(frames: 1 << 17)
    }
    mutating func captured(_ l: Float, _ r: Float, now: Double) {
        if abs(l) > Streamer.floor || abs(r) > Streamer.floor { lastLoud = now }
        capture.append(l, r)
    }
    func hearsSound(now: Double) -> Bool { lastLoud >= 0 && now - lastLoud < 0.3 }
    mutating func begin(now: Double) {
        start = now; last = now; owed = 0; silent = 0; starved = true; smooth = 0; stream = Ring(frames: 1 << 20)
    }
    mutating func end() { start = nil }

    /// Frames due at `now`. nil means the Mac slept or stalled: begin again.
    mutating func pull(now: Double) -> [Float]? {
        guard start != nil else { return [] }
        if now - last > 0.5 { return nil }
        owed += (now - last) * streamRate; last = now
        let due = Int64(owed)
        if due <= 0 { return [] }
        owed -= Double(due)
        let want = Streamer.lead * captureRate
        if starved, Double(capture.end) - pos > want || pos > Double(capture.end) || pos == 0 {
            pos = max(0, Double(capture.end) - want); starved = false; smooth = 0
        }
        smooth += ((Double(capture.end) - pos - want) / captureRate - smooth) * 0.02
        let step = captureRate / streamRate * (1 + max(-0.002, min(0.002, smooth * 0.1)))
        var out = [Float](); out.reserveCapacity(Int(due) * 2)
        var loud = false
        for _ in 0..<due {
            var s: (Float, Float) = (0, 0)
            if !starved {
                if pos + Double(Sinc.half) + 1 < Double(capture.end) { s = sinc.read(capture, pos); pos += step } else { starved = true }
            }
            if abs(s.0) > Streamer.floor || abs(s.1) > Streamer.floor { loud = true }
            stream.append(s.0, s.1); out.append(s.0); out.append(s.1)
        }
        silent = loud ? 0 : silent + Double(due) / streamRate
        return out
    }
}

/// Reads the stream back later, for the Mac's own speakers, following the output device's clock.
struct DelayedReader {
    private var pos: Double?
    private let sinc = Sinc(cutoff: 0.97)
    mutating func reset() { pos = nil }
    /// `want` is the stream position that should be heard for the first of `count` frames.
    mutating func read(_ stream: Ring, want: Double, count: Int, _ put: (Int, Float, Float) -> Void) {
        var p = pos ?? want
        if abs(want - p) > 0.03 * streamRate { p = want }
        let step = 1 + max(-0.003, min(0.003, (want - p) / streamRate * 0.2))
        for i in 0..<count {
            let s = p < 0 ? (0, 0) : sinc.read(stream, p)
            put(i, s.0, s.1); p += step
        }
        pos = p
    }
}

/// When the speakers play what. OwnTone plays frame n at a fixed time after its start, by the Mac's
/// monotonic clock. The position it reports can only lag behind that, because it misses a timer tick
/// now and then. So the furthest it has been ahead is the truth, and the rest is lag.
struct Anchor {
    private(set) var offset: Double?        // position minus clock, in seconds
    private(set) var lag = 0.0              // how much of OwnTone's 2 second buffer is used up
    private var recent = [Double]()
    mutating func update(position: Double, clock: Double) {
        let now = position - clock
        offset = max(offset ?? now, now)
        recent.append(offset! - now); if recent.count > 9 { recent.removeFirst() }
        lag = median(recent)
    }
}

/// Peak and average level of the last few seconds, in decibels below full scale.
struct Meter {
    private var blocks = [(peak: Float, power: Double, n: Int)](), peak: Float = 0, power = 0.0, n = 0
    mutating func add(_ x: [Float]) {
        for v in x { peak = max(peak, abs(v)); power += Double(v) * Double(v) }
        n += x.count
        if n >= 88_200 { blocks.append((peak, power, n)); if blocks.count > 10 { blocks.removeFirst() }; peak = 0; power = 0; n = 0 }
    }
    var levels: (peak: Double, average: Double)? {
        let total = blocks.reduce(0) { $0 + $1.n }, top = blocks.map(\.peak).max() ?? 0
        guard total > 0, top > 0 else { return nil }
        return (20 * log10(Double(top)), 10 * log10(blocks.reduce(0) { $0 + $1.power } / Double(total)))
    }
}

func pcm16(_ x: [Float]) -> [UInt8] {
    var out = [UInt8](); out.reserveCapacity(x.count * 2)
    for v in x {
        let s = Int16(max(-32768, min(32767, (v * 32767).rounded())))
        out.append(UInt8(truncatingIfNeeded: s)); out.append(UInt8(truncatingIfNeeded: s >> 8))
    }
    return out
}

func median(_ v: [Double]) -> Double { let s = v.sorted(); return s.isEmpty ? 0 : s[s.count / 2] }

func selfTest() -> Bool {
    var ok = true
    func check(_ name: String, _ pass: Bool, _ note: String = "") { print(pass ? "ok   " : "FAIL ", name, note); if !pass { ok = false } }
    // A 1 kHz tone from devices running fast and slow must come out as a clean tone on the Mac's clock.
    for (rate, ppm) in [(48_000.0, 150.0), (44_100.0, -150.0)] {
        var s = Streamer(); s.setRate(rate)
        let real = rate * (1 + ppm / 1e6); var n = 0, t = 0.0, all = [Float](), began = false, total = 0
        while t < 30 {
            t += 0.01
            while Double(n) < t * real { let v = Float(0.5 * sin(2 * .pi * 1000 * Double(n) / real)); s.captured(v, -v, now: t); n += 1 }
            if !began, s.hearsSound(now: t), t > 0.1 { s.begin(now: t); began = true }
            let o = s.pull(now: t) ?? []; total += o.count / 2
            if t > 25 { all += o }
        }
        check("\(Int(rate)) Hz, \(Int(ppm)) ppm: frame count follows the Mac's clock", abs(Double(total) - (t - s.start!) * streamRate) < 2)
        // Fit the tone in 50 ms windows, so slow settling of the clock isn't counted as distortion.
        let m = 2205; var worst = -200.0, level = 0.0
        for win in 0..<20 {
            var a = 0.0, b = 0.0, err = 0.0
            func w(_ i: Int) -> Double { 2 * .pi * 1000 * Double(i) / streamRate }
            func v(_ i: Int) -> Double { Double(all[(win * m + i) * 2]) }
            for i in 0..<m { a += v(i) * sin(w(i)); b += v(i) * cos(w(i)) }
            a *= 2 / Double(m); b *= 2 / Double(m)
            for i in 0..<m { let d = v(i) - a * sin(w(i)) - b * cos(w(i)); err += d * d }
            worst = max(worst, 10 * log10(err / Double(m) / 0.125 + 1e-20)); level = (a * a + b * b).squareRoot()
        }
        check("  the tone stays clean", worst < -50 && abs(level - 0.5) < 0.01, String(format: "(residue %.0f dB)", worst))
        check("  left and right stay apart", abs(all[1001 * 2] + all[1001 * 2 + 1]) < 0.001)
    }
    var s = Streamer(); s.setRate(48_000); s.begin(now: 1)
    check("nothing captured gives silence", s.pull(now: 1.2)?.allSatisfy { $0 == 0 } == true && s.silent > 0.19 && s.stream.end > 8000)
    check("a stall asks for a new start", s.pull(now: 5) == nil)
    check("no session gives nothing", { var e = Streamer(); return e.pull(now: 3)?.isEmpty == true }())
    check("no sound means no start", !s.hearsSound(now: 5))
    // The Mac's playback lands on the asked delay, on a device clock that is 200 ppm fast.
    var ring = Ring(frames: 1 << 20); for i in 0..<900_000 { ring.append(i == 800_000 ? 1 : 0, 0) }
    var rd = DelayedReader(), heard = -1.0, best: Float = 0, hw = 0.0
    while hw < 20 {
        rd.read(ring, want: (hw - 1.5) * streamRate, count: 512) { i, l, _ in if l > best { best = l; heard = hw + Double(i) / streamRate } }
        hw += 512 / (streamRate * 1.0002)
    }
    check("the Mac plays a click on time", abs(heard - (800_000 / streamRate + 1.5)) < 0.002, String(format: "(off by %.2f ms)", (heard - 800_000 / streamRate - 1.5) * 1000))
    // An hour of a player that loses 10 to 30 ms now and then, reporting in 10 ms steps.
    var anchor = Anchor(), lost = 0.0, t = 100.0
    for i in 0..<7190 {
        t += 0.5; if i % 300 == 299 { lost += [0.01, 0.02, 0.03][i / 300 % 3] }
        anchor.update(position: ((t - 102.6 - lost + 5) * 100).rounded(.down) / 100, clock: t + Double(i % 7) / 1000)
    }
    check("lost ticks don't move the Mac", abs(anchor.offset! + 97.6) < 0.011, String(format: "(off by %.0f ms after losing %.0f)", (anchor.offset! + 97.6) * 1000, lost * 1000))
    check("lost ticks are counted", abs(anchor.lag - lost) < 0.02)
    var meter = Meter(); meter.add((0..<176_400).map { Float(0.5 * sin(Double($0) * 0.1)) })
    check("the meter reads a half-scale tone", abs(meter.levels!.peak + 6.02) < 0.05 && abs(meter.levels!.average + 9.03) < 0.05)
    check("samples clamp", pcm16([2, -2, 0]) == [255, 127, 0, 128, 0, 0])
    return ok
}
