import Foundation

struct YardProgress: Codable, Equatable {
    static let price = 15
    static let fitGoal = 40
    private static let pileAfter: TimeInterval = 5 * 60

    private(set) var bank = 0
    private(set) var helper = false
    private(set) var pile = 0
    private(set) var charge = 0
    private(set) var fitUntil = Date.distantPast
    var sound = true

    // Keep the actual checkpoint separate from partial work so a nearly
    // finished deposit can't turn a 299-second absence into a five-minute one.
    private var settledAt: Date
    private var partialSeconds: TimeInterval = 0

    init(now: Date) {
        settledAt = now
    }

    mutating func tickle(multiplier: Int, at now: Date) -> Int {
        // Finish any overdue deposits before this touch can start a new Fit.
        advance(to: now)
        if settledAt >= fitUntil {
            charge += multiplier
            if charge >= Self.fitGoal {
                charge = 0
                fitUntil = settledAt.addingTimeInterval(8)
            }
        }
        let earned = multiplier * (settledAt < fitUntil ? 3 : 1)
        bank += earned
        return earned
    }

    mutating func hire(at now: Date) -> Bool {
        guard !helper, bank >= Self.price else { return false }
        bank -= Self.price
        helper = true
        settledAt = max(now, settledAt)
        return true
    }

    @discardableResult
    mutating func advance(to now: Date) -> Int {
        settle(to: now, away: false)
    }

    @discardableResult
    mutating func returnToYard(at now: Date) -> Int {
        settle(to: now, away: true)
    }

    private mutating func settle(to now: Date, away: Bool) -> Int {
        guard now > settledAt else { return 0 }
        let elapsed = now.timeIntervalSince(settledAt)
        let fitSeconds = max(0, fitUntil.timeIntervalSince(settledAt))
        settledAt = now
        guard helper else { return 0 }

        let work = away ? Self.awayWork(elapsed) : elapsed
        let seconds = partialSeconds + work
        let deposits = Int(seconds / 2)
        // A delayed frame can straddle the end of a Fit. Count only deposits
        // due strictly before expiry, never the one exactly at the boundary.
        let beforeExpiry = max(0, Int(ceil((partialSeconds + fitSeconds) / 2)) - 1)
        let earned = deposits + (away ? 0 : min(deposits, beforeExpiry))
        partialSeconds = seconds - Double(deposits * 2)

        if away && elapsed >= Self.pileAfter {
            pile += earned
        } else {
            bank += earned
        }
        return earned
    }

    // The Feather works at full speed for eight hours, then at a quarter
    // of its usual pace for sixteen more. A short absence still earns.
    private static func awayWork(_ elapsed: TimeInterval) -> TimeInterval {
        let hour: TimeInterval = 3600
        return min(elapsed, 8 * hour) + min(max(0, elapsed - 8 * hour), 16 * hour) / 4
    }

    mutating func claim() -> Int {
        let earned = pile
        pile = 0
        bank += earned
        return earned
    }

    mutating func simulateTenMinutes() {
        guard helper, pile == 0 else { return }
        pile = Int(Self.awayWork(10 * 60) / 2)
    }
}
