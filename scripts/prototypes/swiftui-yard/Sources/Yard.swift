import AVFoundation
import Combine
import CoreText
import SwiftUI
import UIKit

@main
struct YardPrototype: App {
    init() {
        for url in Bundle.main.urls(forResourcesWithExtension: "ttf", subdirectory: nil) ?? [] {
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
    }

    var body: some Scene {
        WindowGroup { Yard().preferredColorScheme(.light) }
    }
}

// SwiftUI equivalents of the WHIMSY, SPACE, RADII and SHADOW_SM roles
// in constants/theme.ts. The prototype has no JavaScript runtime.
private enum Paper {
    enum Space {
        static let xxs: CGFloat = 2, xs: CGFloat = 4, sm: CGFloat = 8
        static let md: CGFloat = 12, lg: CGFloat = 16, xl: CGFloat = 24
    }
    enum Radius {
        static let sm: CGFloat = 8, md: CGFloat = 12, lg: CGFloat = 14, xxl: CGFloat = 22
    }
    static let stroke: CGFloat = 2
    static let minTap: CGFloat = 44
    static let shadowOffset: CGFloat = 2

    static let ink = Color(red: 42/255, green: 31/255, blue: 21/255)
    static let white = Color(red: 1, green: 250/255, blue: 240/255)
    static let cream = Color(red: 251/255, green: 238/255, blue: 226/255)
    static let rose = Color(red: 1, green: 214/255, blue: 220/255)
    static let gold = Color(red: 1, green: 216/255, blue: 122/255)
    static let sage = Color(red: 201/255, green: 222/255, blue: 193/255)

    static let title = Font.custom("Caprasimo-Regular", size: 30, relativeTo: .largeTitle)
    static let sectionTitle = Font.custom("Caprasimo-Regular", size: 20, relativeTo: .title3)
    static let counter = Font.custom("Fredoka-Bold", size: 22, relativeTo: .title3)
    static let reward = Font.custom("Fredoka-Bold", size: 34, relativeTo: .largeTitle)
    static let kicker = Font.custom("PatrickHand-Regular", size: 15, relativeTo: .caption)

    static func type(_ style: Font.TextStyle) -> Font {
        let size: CGFloat = switch style {
        case .caption2: 11
        case .caption: 12
        case .footnote: 13
        case .subheadline: 15
        default: 17
        }
        return .custom("Nunito-Bold", size: size, relativeTo: style)
    }
}

// The two speaker paths from components/ui/Icon.tsx on its 24-point grid.
private struct Speaker: View {
    let on: Bool

    var body: some View {
        Path { path in
            path.addLines([CGPoint(x: 4, y: 9.5), CGPoint(x: 8, y: 9.5), CGPoint(x: 13, y: 5),
                           CGPoint(x: 13, y: 19), CGPoint(x: 8, y: 14.5), CGPoint(x: 4, y: 14.5)])
            path.closeSubpath()
            if on {
                path.move(to: CGPoint(x: 16, y: 9.5))
                path.addQuadCurve(to: CGPoint(x: 16, y: 14.5), control: CGPoint(x: 18, y: 12))
                path.move(to: CGPoint(x: 18.5, y: 7.5))
                path.addQuadCurve(to: CGPoint(x: 18.5, y: 16.5), control: CGPoint(x: 22, y: 12))
            } else {
                path.move(to: CGPoint(x: 16, y: 9.5))
                path.addLine(to: CGPoint(x: 21, y: 14.5))
                path.move(to: CGPoint(x: 21, y: 9.5))
                path.addLine(to: CGPoint(x: 16, y: 14.5))
            }
        }
        .stroke(Paper.ink, style: StrokeStyle(lineWidth: Paper.stroke, lineCap: .round, lineJoin: .round))
        .frame(width: Paper.Space.xl, height: Paper.Space.xl)
    }
}

private enum Spot: String, CaseIterable {
    case ears = "Ears", belly = "Belly", trotters = "Trotters"

    init(_ location: CGPoint, size: CGSize) {
        if location.y < size.height * 0.40 { self = .ears }
        else if location.y > size.height * 0.79 { self = .trotters }
        else { self = .belly }
    }

    var multiplier: Int { self == .belly ? 2 : 1 }
    var icon: String { self == .belly ? "heart" : "star" }
}

@MainActor
private final class YardAudio {
    private var players: [String: AVAudioPlayer] = [:]
    private var lastLaugh = Date.distantPast
    private let touch = UIImpactFeedbackGenerator(style: .soft)
    private let reward = UINotificationFeedbackGenerator()

    init() {
        try? AVAudioSession.sharedInstance().setCategory(.ambient)
        for name in ["laugh_1", "laugh_2", "claim", "equip"] {
            if let url = Bundle.main.url(forResource: name, withExtension: "mp3"),
               let player = try? AVAudioPlayer(contentsOf: url) {
                player.prepareToPlay()
                players[name] = player
            }
        }
        touch.prepare()
    }

    func tickle(_ spot: Spot, sound: Bool, now: Date) {
        touch.impactOccurred(intensity: spot == .belly ? 0.65 : 0.4)
        guard sound, now.timeIntervalSince(lastLaugh) >= 0.45 else { return }
        let cue = spot == .belly ? "laugh_2" : "laugh_1"
        guard !players.values.contains(where: \.isPlaying) else { return }
        lastLaugh = now
        play(cue)
    }

    func celebrate(_ cue: String, sound: Bool) {
        reward.notificationOccurred(.success)
        if sound { play(cue) }
    }

    func stop() {
        for player in players.values { player.stop() }
    }

    private func play(_ cue: String) {
        guard let player = players[cue] else { return }
        player.currentTime = 0
        player.play()
    }
}

private struct Yard: View {
    private let save = YardSave()

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.scenePhase) private var phase
    @GestureState private var fingerDown = false
    @State private var audio = YardAudio()
    @State private var progress = YardProgress(now: .now)
    @State private var loaded = false
    @State private var saveFailed = false
    @State private var showPile = false
    @State private var quickReturn = 0
    @State private var returnedAt = Date.distantPast
    @State private var heldSpot: Spot?
    @State private var lastSpot: Spot = .belly
    @State private var touchedAt = Date.distantPast
    @State private var touchValue = 0
    @State private var helperAt = Date.distantPast
    @State private var holdAt = Date.distantPast
    @State private var now = Date()
    private let timer = Timer.publish(every: 0.05, on: .main, in: .common).autoconnect()

    private var inFit: Bool { progress.inFit(at: now) }
    private var helperRate: String {
        let rate = (inFit ? 2.0 : 1.0) / YardProgress.depositInterval
        return "+\(rate.formatted())/sec" + (inFit ? " during fit" : "")
    }
    private var reacting: Bool { now.timeIntervalSince(touchedAt) < 0.34 }

    var body: some View {
        GeometryReader { full in
            ScrollView {
                VStack(spacing: Paper.Space.md) {
                    if saveFailed {
                        Button(loaded ? "Couldn’t save your yard. Try again" : "Couldn’t open your yard. Try again") {
                            if loaded { checkpoint() } else { resume() }
                        }
                        .font(Paper.type(.body))
                        .padding(Paper.Space.md).sticker(Paper.rose, radius: Paper.Radius.md)
                    }
                    if loaded {
                        header
                        yardScene(height: max(260, min(full.size.height - 250, 630)))
                        shop
                        pileButton
                    }
                }
                .padding(.horizontal, Paper.Space.lg)
                .padding(.vertical, Paper.Space.sm)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDisabled(fingerDown)
        }
        .background(Paper.cream.ignoresSafeArea())
        .foregroundStyle(Paper.ink)
        .onReceive(timer, perform: update)
        .onChange(of: fingerDown) { _, down in if !down { heldSpot = nil } }
        .onChange(of: phase, initial: true) { previous, next in
            if next == .active {
                resume()
            } else if previous == .active {
                // Only settle once on active → inactive → background.
                heldSpot = nil
                audio.stop()
                progress.advance(to: .now)
                checkpoint()
            }
        }
        .sheet(isPresented: $showPile) { welcomeBack }
    }

    private var header: some View {
        HStack {
            VStack(alignment: .leading, spacing: Paper.Space.xxs) {
                Text("Rosie’s Yard").font(Paper.title)
                    .accessibilityAddTraits(.isHeader)
                Text("SwiftUI prototype").font(Paper.kicker)
            }
            Spacer()
            Button {
                progress.sound.toggle()
                if !progress.sound { audio.stop() }
                checkpoint()
            } label: {
                Speaker(on: progress.sound)
                    .frame(width: Paper.minTap, height: Paper.minTap)
                    .background(Paper.white, in: Circle())
                    .overlay(Circle().strokeBorder(Paper.ink, lineWidth: Paper.stroke))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(progress.sound ? "Mute sound" : "Unmute sound")
        }
    }

    private func yardScene(height: CGFloat) -> some View {
        GeometryReader { bounds in
            let width = bounds.size.width
            let pigSize = min(width * 0.72, height * 0.63, 310)
            let frame = Int(now.timeIntervalSinceReferenceDate * 8).quotientAndRemainder(dividingBy: 4).remainder + 1

            ZStack(alignment: .bottom) {
                artwork("homestead_barn")
                    .scaledToFill()
                    .accessibilityHidden(true)
                    .frame(width: width, height: height, alignment: .bottom)
                Circle()
                    .strokeBorder(Paper.white.opacity(0.8), lineWidth: 7)
                    .overlay {
                        Circle().inset(by: 3.5).trim(from: 0, to: inFit ? 1 : CGFloat(progress.charge) / CGFloat(YardProgress.fitGoal))
                            .stroke(Paper.gold, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                    }
                    .frame(width: pigSize * 1.10, height: pigSize * 1.10)
                    .accessibilityHidden(true)
                    .overlay { pig(size: pigSize, frame: frame) }
                    .padding(.bottom, Paper.Space.lg)
                if progress.helper {
                    VStack(spacing: Paper.Space.xxs) {
                        artwork("blue_feather").scaledToFit().frame(width: 40, height: 40)
                        Text(now.timeIntervalSince(helperAt) < 0.40 ? "+\(inFit ? 2 : 1)" : "Feather")
                            .font(Paper.type(.caption2))
                    }
                    .padding(Paper.Space.sm)
                    .sticker(Paper.sage, radius: Paper.Radius.lg)
                    .rotationEffect(.degrees(7))
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .padding([.trailing, .bottom], Paper.Space.md)
                    .accessibilityHidden(true)
                }

                VStack {
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: Paper.Space.xxs) {
                            Text("\(progress.bank.formatted()) Giggles")
                                .font(Paper.counter).monospacedDigit()
                                .accessibilityIdentifier("yard.giggles")
                            if quickReturn > 0 && now.timeIntervalSince(returnedAt) < 5 {
                                Text("Feather added +\(quickReturn) while away").font(Paper.type(.caption))
                            } else {
                                Text(progress.helper ? helperRate : "Tap or hold Rosie")
                                    .font(Paper.type(.caption))
                            }
                        }
                        .padding(.horizontal, Paper.Space.md).padding(.vertical, Paper.Space.sm).sticker(Paper.white, radius: Paper.Radius.md)
                        Spacer(minLength: Paper.Space.xs)
                        if inFit {
                            Text("Giggle fit!").font(Paper.type(.subheadline))
                                .padding(Paper.Space.sm).sticker(Paper.gold, radius: Paper.Radius.md)
                                .accessibilityAddTraits(.updatesFrequently)
                        }
                    }
                    Spacer()
                }
                .padding(Paper.Space.md)
                .allowsHitTesting(false)
            }
        }
        .frame(height: height)
        .clipShape(.rect(cornerRadius: Paper.Radius.xxl))
        .overlay {
            RoundedRectangle(cornerRadius: Paper.Radius.xxl)
                .strokeBorder(inFit ? Paper.gold : Paper.ink, lineWidth: inFit ? 5 : 2)
                .allowsHitTesting(false)
        }
    }

    private func pig(size: CGFloat, frame: Int) -> some View {
        ZStack {
            artwork("\(reacting || inFit ? "happy" : "idle")_\(reduceMotion ? 1 : frame)")
                .scaledToFit()
                .scaleEffect(x: reacting && !reduceMotion ? 1.035 : 1, y: reacting && !reduceMotion ? 0.96 : 1, anchor: .bottom)
                .animation(reduceMotion ? nil : .spring(duration: 0.23, bounce: 0.4), value: reacting)
            if reacting {
                HStack(spacing: Paper.Space.xs) {
                    artwork(lastSpot.icon).scaledToFit().frame(width: 21, height: 21)
                    Text("\(lastSpot.rawValue) +\(touchValue)").font(Paper.type(.subheadline))
                }
                .padding(Paper.Space.sm).sticker(Paper.gold, radius: Paper.Radius.sm)
                .offset(x: lastSpot == .ears ? -30 : 32, y: lastSpot == .trotters ? size * 0.36 : -size * 0.34)
                .accessibilityHidden(true)
            }
        }
        .frame(width: size, height: size)
        .contentShape(.rect)
        .gesture(
            DragGesture(minimumDistance: 0)
                .updating($fingerDown) { _, state, _ in state = true }
                .onChanged { drag in
                    let spot = Spot(drag.location, size: CGSize(width: size, height: size))
                    if heldSpot == nil {
                        tickle(spot, at: .now)
                        holdAt = Date.now.addingTimeInterval(0.35)
                    }
                    heldSpot = spot
                }
        )
        .accessibilityElement(children: .ignore)
        .accessibilityIdentifier("yard.rosie")
        .accessibilityLabel("Tickle Rosie")
        .accessibilityValue(inFit ? "Giggle fit" : "")
        .accessibilityHint("Double tap to tickle her belly, or choose a tickle spot from Actions.")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { tickle(.belly, at: .now) }
        .accessibilityActions {
            ForEach(Spot.allCases, id: \.self) { spot in
                Button("Tickle \(spot.rawValue.lowercased())") { tickle(spot, at: .now) }
            }
        }
    }

    private var shop: some View {
        VStack(alignment: .leading, spacing: Paper.Space.sm) {
            Text("Helpers").font(Paper.sectionTitle).accessibilityAddTraits(.isHeader)
            Button {
                guard progress.hire(at: .now) else { return }
                checkpoint()
                audio.celebrate("equip", sound: progress.sound)
            } label: {
                HStack(spacing: Paper.Space.sm) {
                    artwork("blue_feather").scaledToFit().padding(Paper.Space.xs).frame(width: 38, height: 38)
                        .background(progress.helper ? Paper.sage : Paper.rose, in: Circle())
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: Paper.Space.xxs) {
                        Text("Feather on a String").font(Paper.type(.subheadline))
                        Text(progress.helper ? "Working in the yard" : "Earns 1 Giggle every \(YardProgress.depositInterval.formatted()) sec")
                            .font(Paper.type(.caption))
                    }
                    Spacer(minLength: 0)
                    Text(progress.helper ? "Hired" : "Buy · \(YardProgress.price)")
                        .font(Paper.type(.subheadline))
                        .padding(Paper.Space.sm)
                        .sticker(progress.helper ? Paper.sage : progress.canHire ? Paper.gold : Paper.cream, radius: Paper.Radius.sm)
                }
                .padding(Paper.Space.sm)
                .sticker(Paper.white, radius: Paper.Radius.lg)
            }
            .buttonStyle(.plain)
            .disabled(!progress.canHire)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("yard.feather")
            .accessibilityHint(progress.helper ? "Already hired" : "Costs \(YardProgress.price) Giggles")
        }
    }

    private var pileButton: some View {
        Button {
            if progress.pile == 0 {
                progress.simulateTenMinutes()
                checkpoint()
            }
            showPile = progress.pile > 0
        } label: {
            Text(progress.pile > 0 ? "Welcome-back pile · +\(progress.pile.formatted()) Giggles" : "Test · Jump ahead 10 min")
                .font(Paper.type(.subheadline))
                .frame(maxWidth: .infinity, minHeight: Paper.minTap)
                .sticker(progress.pile > 0 ? Paper.gold : Paper.rose, radius: Paper.Radius.lg)
        }
        .buttonStyle(.plain)
        .disabled(!progress.helper)
        .opacity(progress.helper ? 1 : 0.55)
        .accessibilityIdentifier(progress.pile > 0 ? "yard.pile" : "yard.time-jump")
        .accessibilityHint(progress.pile > 0 ? "Open your Feather’s earnings" : "Try time away after hiring the Feather")
    }

    private var welcomeBack: some View {
        ScrollView {
            VStack(spacing: Paper.Space.md) {
                Text("Welcome back!").font(Paper.title)
                    .accessibilityAddTraits(.isHeader)
                Text("Your Feather kept tickling while you were away.")
                    .font(Paper.type(.body))
                artwork("happy_1").scaledToFit().frame(height: 128)
                    .accessibilityHidden(true)
                Text("+\(progress.pile.formatted()) Giggles").font(Paper.reward)
                Button {
                    guard progress.claim() > 0 else { return }
                    checkpoint()
                    showPile = false
                    audio.celebrate("claim", sound: progress.sound)
                } label: {
                    Text("Claim pile").font(Paper.type(.headline))
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .sticker(Paper.gold, radius: Paper.Radius.lg)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("yard.claim")
                Button("Close") { showPile = false }
                    .font(Paper.type(.subheadline)).frame(minHeight: Paper.minTap)
                    .buttonStyle(.plain)
            }
            .multilineTextAlignment(.center)
            .padding(Paper.Space.xl)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .presentationDetents(textSize.isAccessibilitySize ? [.large] : [.medium, .large])
        .presentationBackground(Paper.white)
    }

    private func resume() {
        let firstLaunch = !loaded
        if firstLaunch {
            do {
                progress = try save.load() ?? YardProgress(now: .now)
                loaded = true
            } catch {
                // Keep the existing file intact if it cannot be read.
                saveFailed = true
                return
            }
        }
        now = .now
        let oldPile = progress.pile
        let earned = progress.returnToYard(at: now)
        checkpoint()
        if progress.pile > oldPile || (firstLaunch && progress.pile > 0) {
            showPile = true
        }
        quickReturn = progress.pile == oldPile ? earned : 0
        returnedAt = now
    }

    private func checkpoint() {
        guard loaded else { return }
        do {
            try save.write(progress)
            saveFailed = false
        } catch {
            saveFailed = true
        }
    }

    private func update(_ time: Date) {
        guard loaded, phase == .active else { return }
        now = time
        if progress.helper, progress.advance(to: time) > 0 {
            helperAt = time
            checkpoint()
        }
        if let spot = heldSpot, time >= holdAt {
            tickle(spot, at: time)
            holdAt = time.addingTimeInterval(0.25)
        }
    }

    private func tickle(_ spot: Spot, at time: Date) {
        guard loaded, phase == .active else { return }
        now = time
        touchValue = progress.tickle(multiplier: spot.multiplier, at: time)
        checkpoint()
        lastSpot = spot
        touchedAt = time
        audio.tickle(spot, sound: progress.sound, now: time)
    }
}

// The app shares loose art files with the Expo game, outside an asset catalog.
private let pictures: [String: UIImage] = {
    let files = ["png", "jpg"].flatMap { Bundle.main.urls(forResourcesWithExtension: $0, subdirectory: nil) ?? [] }
    return Dictionary(uniqueKeysWithValues: files.compactMap { url in
        UIImage(contentsOfFile: url.path).map { (url.deletingPathExtension().lastPathComponent, $0) }
    })
}()

private func artwork(_ name: String) -> Image {
    guard let image = pictures[name] else {
        assertionFailure("Missing yard artwork: \(name)")
        return Image(uiImage: UIImage())
    }
    return Image(uiImage: image).resizable()
}

private extension View {
    func sticker(_ fill: Color, radius: CGFloat) -> some View {
        background {
            RoundedRectangle(cornerRadius: radius)
                .fill(fill)
                .shadow(color: Paper.ink, radius: 0, x: Paper.shadowOffset, y: Paper.shadowOffset)
        }
        .overlay { RoundedRectangle(cornerRadius: radius).strokeBorder(Paper.ink, lineWidth: Paper.stroke) }
    }
}
