// Tells OwnTone what Spotify is playing, so TVs and receivers can show the song and its cover.
// Usage: nowplaying PIPE.metadata, or nowplaying --self-test
//
// Spotify announces each change to this Mac's other apps, so no permission or sign-in is needed. The cover
// comes from Spotify's public page for the song. OwnTone reads the details in Shairport Sync's format. The
// song's position is left out: it would change the position the helper keeps this Mac in time with.
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGPIPE, SIG_IGN)

struct Song: Equatable { var id = "", title = "", artist = "", album = "" }

func item(_ type: String, _ code: String, _ data: Data) -> Data {
    let hex = { (s: String) in s.utf8.map { String(format: "%02x", $0) }.joined() }
    return Data("<item><type>\(hex(type))</type><code>\(hex(code))</code><length>\(data.count)</length>\n<data encoding=\"base64\">\n\(data.base64EncodedString())</data></item>\n".utf8)
}
func message(_ s: Song, _ cover: Data?) -> Data {
    var d = Data()
    for (code, text) in [("minm", s.title), ("asar", s.artist), ("asal", s.album)] where !text.isEmpty { d += item("core", code, Data(text.utf8)) }
    if let cover { d += item("ssnc", "PICT", cover) }
    return d
}

/// Hands OwnTone the latest message, and again whenever it opens the pipe for a new stream.
final class Pipe {
    private let path: String, queue = DispatchQueue(label: "pipe")
    private var fd: Int32 = -1, latest = Data(), sent = true
    init(_ path: String) { self.path = path; tick() }
    func send(_ d: Data) { queue.async { self.latest = d; self.sent = false; self.push() } }
    private func tick() { queue.asyncAfter(deadline: .now() + 0.5) { self.push(); self.tick() } }
    private func drop() { if fd >= 0 { close(fd) }; fd = -1; sent = false }
    private func push() {
        if fd >= 0 {
            // macOS doesn't say when a pipe's reader has gone. A blank line, which OwnTone skips, finds out.
            if write(fd, "\n", 1) < 0, errno != EAGAIN { drop() }
        }
        guard !latest.isEmpty else { return }
        if fd < 0 { fd = open(path, O_WRONLY | O_NONBLOCK); if fd < 0 { return }; sent = false }   // fails until OwnTone is reading
        if sent { return }
        var at = 0
        while at < latest.count {
            let n = latest.withUnsafeBytes { write(fd, $0.baseAddress! + at, $0.count - at) }
            if n > 0 { at += n; continue }
            var p = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
            // A half-sent item would spoil the next one, so start over on a fresh connection.
            if errno != EAGAIN || poll(&p, 1, 2000) <= 0 { drop(); return }
        }
        sent = true
    }
}

func fetch(_ url: URL) async -> Data? {
    var r = URLRequest(url: url); r.timeoutInterval = 8
    guard let (d, a) = try? await URLSession.shared.data(for: r), (a as? HTTPURLResponse)?.statusCode == 200 else { return nil }
    return d
}
func coverURL(_ thumbnail: String) -> URL? {
    // The same cover at 640 pixels instead of 300.
    guard let u = URL(string: thumbnail.replacingOccurrences(of: "ab67616d00001e02", with: "ab67616d0000b273")), u.scheme == "https",
          let h = u.host, [".spotifycdn.com", ".scdn.co"].contains(where: h.hasSuffix) else { return nil }
    return u
}
func cover(_ id: String) async -> Data? {
    let parts = id.split(separator: ":")
    guard parts.count == 3, parts[0] == "spotify", ["track", "episode"].contains(parts[1]), parts[2].allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }),
          let page = await fetch(URL(string: "https://open.spotify.com/oembed?url=\(id)")!),
          let j = try? JSONSerialization.jsonObject(with: page) as? [String: Any],
          let u = (j["thumbnail_url"] as? String).flatMap(coverURL), let d = await fetch(u) else { return nil }
    // OwnTone takes JPEG or PNG up to 1 MB, counted after encoding.
    return d.count < 700_000 && (d.starts(with: [0xff, 0xd8]) || d.starts(with: [0x89, 0x50])) ? d : nil
}

func selfTest() -> Never {
    func check(_ ok: Bool, _ what: String) { print(ok ? "ok" : "FAILED", what); if !ok { exit(1) } }
    let path = NSTemporaryDirectory() + "nowplaying-\(getpid())"
    check(mkfifo(path, 0o600) == 0, "made a pipe")
    defer { unlink(path) }
    func read(_ want: Int) -> Data {
        let r = open(path, O_RDONLY | O_NONBLOCK); defer { close(r) }
        var d = Data(), b = [UInt8](repeating: 0, count: 65536)
        for _ in 0..<300 where d.count < want { let n = Darwin.read(r, &b, b.count); if n > 0 { d += b[0..<n]; while d.first == 10 { d.removeFirst() } } else { usleep(10_000) } }
        return d
    }
    let m = message(Song(id: "x", title: "A & <B>", artist: "É", album: ""), Data([0xff, 0xd8]) + Data(count: 300_000)), p = Pipe(path)
    check(String(decoding: m.prefix(120), as: UTF8.self).hasPrefix("<item><type>636f7265</type><code>6d696e6d</code><length>7</length>\n<data encoding=\"base64\">\nQSAmIDxCPg==</data></item>\n"), "wrote the format OwnTone reads")
    check(!String(decoding: m, as: UTF8.self).contains("6173616c"), "left out an empty album")
    p.send(m)
    check(read(m.count).prefix(m.count) == m, "sent the song and its cover")
    usleep(1_200_000)
    check(read(m.count).prefix(m.count) == m, "sent them again to a new stream")
    check(coverURL("https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e02aa")?.path == "/image/ab67616d0000b273aa", "asked for the larger cover")
    check(coverURL("https://example.com/a") == nil && coverURL("http://i.scdn.co/a") == nil, "refused a cover from elsewhere")
    unlink(path); exit(0)
}

guard CommandLine.arguments.count == 2 else { print("usage: nowplaying PIPE.metadata | --self-test"); exit(2) }
if CommandLine.arguments[1] == "--self-test" { selfTest() }

let pipe = Pipe(CommandLine.arguments[1])
var now = Song(), job: Task<Void, Never>?
DistributedNotificationCenter.default().addObserver(forName: .init("com.spotify.client.PlaybackStateChanged"), object: nil, queue: .main) { n in
    let i = n.userInfo ?? [:], s = Song(id: i["Track ID"] as? String ?? "", title: i["Name"] as? String ?? "", artist: i["Artist"] as? String ?? "", album: i["Album"] as? String ?? "")
    guard !s.title.isEmpty, s != now else { return }
    now = s; job?.cancel()
    job = Task {
        var c = await cover(s.id)
        if Task.isCancelled { return }
        pipe.send(message(s, c))
        if c == nil, !s.id.hasPrefix("spotify:ad") {
            try? await Task.sleep(for: .seconds(5)); if Task.isCancelled { return }
            c = await cover(s.id); if Task.isCancelled { return }
            if c != nil { pipe.send(message(s, c)) } else { print("No cover for this song") }
        }
    }
}
RunLoop.main.run()
