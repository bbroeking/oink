import Foundation

@main
struct YardProgressTests {
    static func time(_ seconds: TimeInterval) -> Date {
        Date(timeIntervalSince1970: 1_800_000_000 + seconds)
    }

    static func reload(_ progress: YardProgress) throws -> YardProgress {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let save = YardSave(url: dir.appending(path: "yard.json"))
        let firstLaunch = try save.load()
        precondition(firstLaunch == nil)
        try save.write(YardProgress(now: time(-1)))
        try save.write(progress)
        guard let restored = try save.load() else { fatalError("Missing saved yard") }
        precondition(restored == progress)
        return restored
    }

    static func hiredYard() -> YardProgress {
        var yard = YardProgress(now: time(0))
        for _ in 0..<15 {
            precondition(yard.tickle(multiplier: 1, at: time(0)) == 1)
        }
        precondition(yard.hire(at: time(0)))
        precondition(yard.bank == 0 && yard.helper)
        return yard
    }

    static func checkUnreadableSave() throws {
        let url = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: url) }
        let invalid = Data("incomplete".utf8)
        try invalid.write(to: url)
        do {
            _ = try YardSave(url: url).load()
            fatalError("An unreadable save must not be treated as a fresh yard")
        } catch is DecodingError {
            let original = try Data(contentsOf: url)
            precondition(original == invalid)
        }
    }

    static func main() throws {
        try checkUnreadableSave()
        var fresh = YardProgress(now: time(0))
        precondition(fresh.sound && !fresh.hire(at: time(0)))
        fresh.simulateTenMinutes()
        precondition(fresh.pile == 0 && fresh.returnToYard(at: time(600)) == 0)

        var active = hiredYard()
        active.sound = false
        for _ in 0..<12 {
            precondition(active.tickle(multiplier: 2, at: time(0)) == 2)
        }
        precondition(!active.hire(at: time(0)))
        active = try reload(active)
        precondition(active.charge == 39 && active.bank == 24 && !active.sound)
        precondition(active.tickle(multiplier: 2, at: time(0)) == 6)
        precondition(active.charge == 0 && active.fitUntil == time(8))
        active = try reload(active)
        var corrected = active
        precondition(corrected.returnToYard(at: time(-60)) == 0)
        precondition(!corrected.inFit(at: time(-60)))
        precondition(corrected.tickle(multiplier: 1, at: time(-59)) == 1)
        precondition(corrected.advance(to: time(0)) == 0)
        precondition(corrected.advance(to: time(2)) == 1)
        var away = active
        precondition(away.returnToYard(at: time(6)) == 3 && away.bank == 33)
        precondition(active.advance(to: time(10)) == 8 && active.bank == 38)
        precondition(active.tickle(multiplier: 1, at: time(10)) == 1)

        var brief = hiredYard()
        precondition(brief.advance(to: time(1.75)) == 0)
        brief = try reload(brief)
        precondition(brief.returnToYard(at: time(301)) == 150)
        precondition(brief.pile == 0 && brief.bank == 150)
        precondition(brief.advance(to: time(302)) == 1)

        var pending = hiredYard()
        precondition(pending.returnToYard(at: time(300)) == 150)
        precondition(pending.bank == 0 && pending.pile == 150)
        pending = try reload(pending)
        precondition(pending.returnToYard(at: time(300)) == 0)
        precondition(pending.returnToYard(at: time(-500)) == 0)
        precondition(pending.advance(to: time(299)) == 0)
        pending = try reload(pending)
        precondition(pending.returnToYard(at: time(900)) == 300)
        pending.simulateTenMinutes()
        precondition(pending.claim() == 450 && pending.bank == 450)
        pending = try reload(pending)
        precondition(pending.claim() == 0 && pending.bank == 450)
        pending.simulateTenMinutes()
        precondition(pending.claim() == 300 && pending.bank == 750)

        for (seconds, reward) in [(28800, 14400), (28807, 14400), (28808, 14401),
                                  (86400, 21600), (172800, 21600)] {
            var yard = hiredYard()
            let end = time(Double(seconds))
            precondition(yard.returnToYard(at: end) == reward)
            precondition(yard.pile == reward && yard.bank == 0)
            yard = try reload(yard)
            precondition(yard.returnToYard(at: end) == 0)
        }
        print("YardProgress tests passed")
    }
}
