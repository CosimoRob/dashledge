// Sends Spotify's sound, and only Spotify's, to OwnTone while a speaker is on.
import AVFoundation
import CoreAudio
import Foundation
import Network

setvbuf(stdout, nil, _IOLBF, 0)
if CommandLine.arguments.contains("--self-test") { exit(selfTest() ? 0 : 1) }

let folder = URL(fileURLWithPath: Bundle.main.object(forInfoDictionaryKey: "HelperFolder") as? String ?? FileManager.default.currentDirectoryPath)
let pipePath = Bundle.main.object(forInfoDictionaryKey: "PipePath") as? String ?? ""
let ownTone = URL(string: "http://localhost:3689/api/")!
let port: NWEndpoint.Port = 8378
let spotify = ["com.spotify.client", "com.spotify.client.helper", "com.spotify.client.helper.renderer", "com.spotify.client.helper.gpu", "com.spotify.client.helper.plugin"]

func log(_ s: String) { print(ISO8601DateFormatter().string(from: Date()), s) }
func seconds(_ host: UInt64) -> Double { Double(AudioConvertHostTimeToNanos(host)) / 1e9 }
func hostNow() -> Double { seconds(mach_absolute_time()) }

struct Settings: Codable { var mac = false; var trimMs = 0 }

final class Tap {
    private var tap = AudioObjectID(kAudioObjectUnknown), device = AudioObjectID(kAudioObjectUnknown), proc: AudioDeviceIOProcID?
    private let queue = DispatchQueue(label: "capture", qos: .userInteractive)

    func start(rate: (Double) -> Void, _ sink: @escaping (UnsafePointer<AudioBufferList>) -> Void) throws {
        let d = CATapDescription(stereoMixdownOfProcesses: [])
        d.name = "Spotify to OwnTone"; d.uuid = UUID(); d.isPrivate = true
        d.bundleIDs = spotify; d.isProcessRestoreEnabled = true     // follows Spotify when it restarts
        d.muteBehavior = .mutedWhenTapped
        try check(AudioHardwareCreateProcessTap(d, &tap), "create the tap")
        var format = AudioStreamBasicDescription(), size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        var address = AudioObjectPropertyAddress(mSelector: kAudioTapPropertyFormat, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        try check(AudioObjectGetPropertyData(tap, &address, 0, nil, &size, &format), "read the tap's format")
        guard format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel == 32, format.mSampleRate > 0 else { stop(); throw Failure("unexpected capture format") }
        rate(format.mSampleRate)
        let about: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Spotify to OwnTone", kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceIsPrivateKey: true, kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: d.uuid.uuidString, kAudioSubTapDriftCompensationKey: true]],
        ]
        try check(AudioHardwareCreateAggregateDevice(about as CFDictionary, &device), "create the capture device")
        try check(AudioDeviceCreateIOProcIDWithBlock(&proc, device, queue) { _, input, _, _, _ in sink(input) }, "read the capture device")
        try check(AudioDeviceStart(device, proc), "start capture")
    }
    func stop() {
        if let proc { AudioDeviceStop(device, proc); AudioDeviceDestroyIOProcID(device, proc) }
        proc = nil
        if device != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(device); device = AudioObjectID(kAudioObjectUnknown) }
        if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap); tap = AudioObjectID(kAudioObjectUnknown) }
    }
    struct Failure: Error, CustomStringConvertible { let description: String; init(_ s: String) { description = s } }
    private func check(_ status: OSStatus, _ what: String) throws {
        if status != noErr { stop(); throw Failure("could not \(what) (\(status))") }
    }
}

final class Helper: @unchecked Sendable {
    private let lock = NSLock()                 // guards streamer, reader, pacer, offset, settings
    private var streamer = Streamer(), reader = DelayedReader(), settings = Settings()
    private var pacer = Pacer(), offsets = [Double](), offset: Double?   // OwnTone's position minus the Mac's clock
    private var settled = false, ours = true, waitUntil: Double?   // is OwnTone ready for a new stream?
    private let work = DispatchQueue(label: "work", qos: .userInteractive)
    private let tap = Tap()
    private var tapped = false, retryAt = 0.0, pipe: Int32 = -1, pending = [UInt8](), misses = 0, lastError = ""
    private var speakersOn = false
    private var engine: AVAudioEngine?
    private let web: URLSession = { let c = URLSessionConfiguration.ephemeral; c.timeoutIntervalForRequest = 3; c.connectionProxyDictionary = [:]; return URLSession(configuration: c) }()
    private var timers = [DispatchSourceTimer]()
    private var settingsFile: URL { folder.appendingPathComponent("settings.json") }

    func run() {
        if let d = try? Data(contentsOf: settingsFile), let s = try? JSONDecoder().decode(Settings.self, from: d) { settings = s }
        every(0.01) { self.tick() }
        every(1) { self.pollSpeakers() }
        every(0.5) { self.pollDelay() }
        NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: nil) { _ in
            self.work.async { self.stopMac() }  // tick starts it again on the new output
        }
    }
    func quit() { work.sync { release() } }
    private func every(_ s: Double, _ f: @escaping () -> Void) {
        let t = DispatchSource.makeTimerSource(queue: work); t.schedule(deadline: .now(), repeating: s, leeway: .milliseconds(1))
        t.setEventHandler(handler: f); t.resume(); timers.append(t)
    }

    // MARK: OwnTone
    private func get(_ path: String, _ done: @escaping ([String: Any]?) -> Void) {
        web.dataTask(with: ownTone.appendingPathComponent(path)) { d, _, _ in
            let j = d.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
            self.work.async { done(j) }
        }.resume()
    }
    private func pollSpeakers() {
        get("outputs") { j in
            guard let list = j?["outputs"] as? [[String: Any]] else {
                self.misses += 1
                if self.misses == 3 { self.speakersOn = false; self.release() }     // OwnTone is gone: Spotify plays on the Mac again
                return
            }
            self.misses = 0
            self.speakersOn = list.contains { $0["selected"] as? Bool == true }
            if !self.tapped { self.settle() }
            if self.speakersOn { self.hold() } else { self.release() }
        }
    }
    /// A resumed pipe plays 2 seconds later than a new one, and OwnTone counts its position differently.
    /// So the last stream is stopped, not left paused, and every stream starts from zero.
    private func settle() {
        get("player") { j in
            guard self.pipe < 0, !self.settled, let state = j?["state"] as? String else { return }
            if state == "stop" || !self.ours { self.settled = true } else { self.stopPlayer() }
        }
    }
    private func stopPlayer() {
        var r = URLRequest(url: ownTone.appendingPathComponent("player/stop")); r.httpMethod = "PUT"
        web.dataTask(with: r).resume()
    }
    /// How long after its capture a frame is heard from the speakers, from OwnTone's own position.
    private func pollDelay() {
        guard pipe >= 0 else {
            if tapped { settle() }
            return
        }
        let asked = hostNow(); lock.lock(); let start = streamer.start; lock.unlock()
        get("player") { j in
            let now = hostNow()
            self.lock.lock(); defer { self.lock.unlock() }
            guard let start, start == self.streamer.start, now - asked < 0.1, j?["state"] as? String == "play",
                  let at = j?["item_progress_ms"] as? Double, at > 0 else { return }
            let heard = at / 1000, behind = Double(self.streamer.stream.end) / streamRate - heard
            guard behind > 0.2, behind < 15 else { return }
            self.offsets.append(heard - (asked + now) / 2); if self.offsets.count > 9 { self.offsets.removeFirst() }
            self.offset = median(self.offsets)
            self.streamer.pace = self.pacer.update(behind)
        }
    }

    // MARK: Capture
    private func hold() {
        guard !tapped, hostNow() >= retryAt else { return }
        do {
            try tap.start(rate: { r in lock.lock(); streamer.setRate(r); lock.unlock() }) { [weak self] in self?.captured($0) }
            tapped = true; lastError = ""; log("capturing Spotify")
        } catch { lastError = "\(error)"; retryAt = hostNow() + 10; log(lastError) }
    }
    private func release() {
        endStream()
        if tapped { tap.stop(); tapped = false; log("released Spotify") }
    }
    private func captured(_ list: UnsafePointer<AudioBufferList>) {
        let b = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: list)), now = hostNow()
        guard let first = b.first, let l = first.mData?.assumingMemoryBound(to: Float.self) else { return }
        let channels = max(1, Int(first.mNumberChannels)), frames = Int(first.mDataByteSize) / 4 / channels
        lock.lock(); defer { lock.unlock() }
        if channels >= 2 { for i in 0..<frames { streamer.captured(l[i * channels], l[i * channels + 1], now: now) } }
        else {
            let r = b.count > 1 ? b[1].mData?.assumingMemoryBound(to: Float.self) ?? l : l
            for i in 0..<frames { streamer.captured(l[i], r[i], now: now) }
        }
    }

    // MARK: Pipe
    private func tick() {
        guard tapped else { return }
        let now = hostNow()
        if pipe < 0 {
            lock.lock(); let sound = streamer.hearsSound(now: now); lock.unlock()
            guard sound, now >= retryAt else { return }
            // Let OwnTone finish the last stream first, but not for ever.
            if !settled {
                if waitUntil == nil { waitUntil = now + 5 }
                if now < waitUntil! { return }
            }
            waitUntil = nil
            var info = stat()
            guard lstat(pipePath, &info) == 0, info.st_mode & S_IFMT == S_IFIFO else { lastError = "the pipe is missing"; retryAt = now + 5; return }
            pipe = open(pipePath, O_WRONLY | O_NONBLOCK | O_NOFOLLOW)
            guard pipe >= 0 else { lastError = "OwnTone is not reading the pipe"; retryAt = now + 2; return }
            lastError = ""; pending = []; ours = true
            lock.lock(); streamer.begin(now: now); offsets = []; offset = nil; pacer.reset(); reader.reset(); lock.unlock()
            log("playing")
        }
        lock.lock(); let block = streamer.pull(now: now), silent = streamer.silent, mac = settings.mac; lock.unlock()
        guard let block, silent < 8 else { endStream(); return }
        pending += pcm16(block)
        while !pending.isEmpty {
            let n = pending.withUnsafeBytes { write(pipe, $0.baseAddress, $0.count) }
            if n > 0 { pending.removeFirst(n); continue }
            if n < 0, errno == EINTR { continue }
            if n < 0, errno != EAGAIN { endStream(); retryAt = now + 1; return }
            break
        }
        if pending.count > 176_400 * 3 { log("OwnTone stopped reading"); endStream(); retryAt = now + 2; return }
        if mac { startMac() } else { stopMac() }
    }
    private func endStream() {
        stopMac()
        guard pipe >= 0 else { return }
        close(pipe); pipe = -1; pending = []; settled = false; waitUntil = nil
        stopPlayer()
        lock.lock(); streamer.end(); offset = nil; offsets = []; pacer.reset(); lock.unlock()
        log("stopped")
    }

    // MARK: This Mac's own speakers
    private func startMac() {
        guard engine == nil, hostNow() >= retryAt else { return }
        let e = AVAudioEngine(), f = AVAudioFormat(standardFormatWithSampleRate: streamRate, channels: 2)!
        let extra = e.outputNode.presentationLatency
        lock.lock(); reader.reset(); lock.unlock()
        let node = AVAudioSourceNode(format: f) { [weak self] silence, time, count, out in
            let b = UnsafeMutableAudioBufferListPointer(out)
            guard let self, b.count > 1, let l = b[0].mData?.assumingMemoryBound(to: Float.self), let r = b[1].mData?.assumingMemoryBound(to: Float.self) else { return noErr }
            self.lock.lock(); defer { self.lock.unlock() }
            guard self.streamer.start != nil, let offset = self.offset, time.pointee.mFlags.contains(.hostTimeValid) else {
                for i in 0..<Int(count) { l[i] = 0; r[i] = 0 }
                silence.pointee = true; return noErr
            }
            let heard = seconds(time.pointee.mHostTime) + extra
            let want = (heard + offset - Double(self.settings.trimMs) / 1000) * streamRate
            self.reader.read(self.streamer.stream, want: want, count: Int(count)) { l[$0] = $1; r[$0] = $2 }
            return noErr
        }
        e.attach(node); e.connect(node, to: e.mainMixerNode, format: f)
        do { try e.start(); engine = e } catch { lastError = "the Mac's sound output did not start"; retryAt = hostNow() + 5 }
    }
    private func stopMac() { engine?.stop(); engine = nil }

    // MARK: Control
    func state() -> [String: Any] {
        work.sync {
            lock.lock(); defer { lock.unlock() }
            var s: [String: Any] = ["mac": settings.mac, "trimMs": settings.trimMs, "speakersOn": speakersOn, "capturing": tapped, "playing": pipe >= 0, "error": lastError]
            if let behind = pacer.behind { s["delayMs"] = Int((behind * 1000).rounded()) }
            return s
        }
    }
    func change(_ j: [String: Any]) -> Bool {
        lock.lock(); var s = settings; lock.unlock()
        for (k, v) in j {
            switch k {
            case "mac": guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return false }; s.mac = n.boolValue
            case "trimMs": guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), abs(n.doubleValue) <= 2000 else { return false }; s.trimMs = n.intValue
            default: return false
            }
        }
        lock.lock(); settings = s; lock.unlock()
        try? JSONEncoder().encode(s).write(to: settingsFile, options: .atomic)
        return true
    }
}

/// A tiny HTTP server for the Dashledge plugin: this Mac only, and every request needs the key.
final class Server: @unchecked Sendable {
    private let helper: Helper, key: String, queue = DispatchQueue(label: "http"), listener: NWListener
    init(_ helper: Helper, key: String) throws {
        self.helper = helper; self.key = key
        let p = NWParameters.tcp; p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port); p.allowLocalEndpointReuse = true
        listener = try NWListener(using: p)
        listener.stateUpdateHandler = { if case .failed(let e) = $0 { log("control port failed: \(e)"); exit(1) } }
        listener.newConnectionHandler = { c in
            c.start(queue: self.queue); self.read(c, Data())
            self.queue.asyncAfter(deadline: .now() + 5) { c.cancel() }
        }
        listener.start(queue: queue)
    }
    private func read(_ c: NWConnection, _ had: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 4096) { d, _, end, error in
            let all = had + (d ?? Data())
            guard error == nil, all.count <= 8192 else { c.cancel(); return }
            guard let split = all.range(of: Data("\r\n\r\n".utf8)) else { if end { c.cancel() } else { self.read(c, all) }; return }
            let lines = String(decoding: all[..<split.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
            var headers = [String: String]()
            for l in lines.dropFirst() { if let i = l.firstIndex(of: ":") { headers[l[..<i].lowercased()] = l[l.index(after: i)...].trimmingCharacters(in: .whitespaces) } }
            let body = all[split.upperBound...], need = Int(headers["content-length"] ?? "0") ?? -1
            guard (0...4096).contains(need) else { c.cancel(); return }
            if body.count < need { if end { c.cancel() } else { self.read(c, all) }; return }
            let (code, json) = self.answer(lines[0].components(separatedBy: " "), headers, Data(body.prefix(need)))
            let out = (try? JSONSerialization.data(withJSONObject: json)) ?? Data()
            let head = "HTTP/1.1 \(code) \(code == 200 ? "OK" : "Error")\r\nContent-Type: application/json\r\nContent-Length: \(out.count)\r\nConnection: close\r\n\r\n"
            c.send(content: Data(head.utf8) + out, completion: .contentProcessed { _ in c.cancel() })
        }
    }
    private func answer(_ request: [String], _ headers: [String: String], _ body: Data) -> (Int, [String: Any]) {
        let given = Array((headers["authorization"] ?? "").utf8), real = Array("Bearer \(key)".utf8)
        guard given.count == real.count, zip(given, real).reduce(0, { $0 | ($1.0 ^ $1.1) }) == 0 else { return (401, ["error": "wrong key"]) }
        guard request.count >= 2, request[1] == "/v1/state" else { return (404, ["error": "not found"]) }
        switch request[0] {
        case "GET": return (200, helper.state())
        case "POST":
            guard let j = try? JSONSerialization.jsonObject(with: body) as? [String: Any], helper.change(j) else { return (400, ["error": "bad request"]) }
            return (200, helper.state())
        default: return (405, ["error": "method"])
        }
    }
}

signal(SIGPIPE, SIG_IGN)
guard let key = try? String(contentsOf: folder.appendingPathComponent("key"), encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines), key.count >= 32 else { log("no key; run install.sh"); exit(1) }
let helper = Helper()
let server = try Server(helper, key: key)
signal(SIGTERM, SIG_IGN); signal(SIGINT, SIG_IGN)
let stops = [SIGTERM, SIGINT].map { s -> DispatchSourceSignal in
    let d = DispatchSource.makeSignalSource(signal: s, queue: .main); d.setEventHandler { helper.quit(); exit(0) }; d.resume(); return d
}
helper.run()
log("started")
dispatchMain()
