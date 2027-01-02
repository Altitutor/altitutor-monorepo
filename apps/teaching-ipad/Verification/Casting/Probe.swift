import SwiftUI
import PDFKit
import PencilKit
import TeachingCore

// This entry point replaces the app entry point only in the disposable test copy.
@main struct CastingProbe: App {
    var body: some Scene { WindowGroup { ProbeHost().ignoresSafeArea() } }
}

struct ProbeHost: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> ProbeController { ProbeController() }
    func updateUIViewController(_ controller: ProbeController, context: Context) {}
}

@MainActor final class ProbeController: UIViewController, UIGestureRecognizerDelegate {
    private var coordinator: PDFDocumentSurface.Coordinator?
    private let audience = UIHostingController(rootView: ClassroomView())
    private let result = UILabel()
    private var monitor: Timer?
    private var root: URL?
    private var pdf: PDFView?
    private var liveInkSeen = false
    private var beganAt: CFTimeInterval?
    private weak var zoomGesture: UIPinchGestureRecognizer?
    private var zoomBaseline: (source: Int, audience: Int)?
    private var liveZoomSeen = false
    private let model = TeachingModel()

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { do { try await prepare() } catch { result.text = "ERROR: \(error)" } }
    }

    private func prepare() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        self.root = root
        let tutorID = UUID()
        let session = UUID(), store = try LessonStore(root: root, tutorID: tutorID)
        if ProcessInfo.processInfo.arguments.contains("tools-probe") {
            result.frame = CGRect(x: 0, y: view.bounds.height - 45, width: view.bounds.width, height: 45)
            result.backgroundColor = .white; result.accessibilityIdentifier = "casting-result"
            view.addSubview(result)
            let picker = TeachingDrawingTools.makePicker(state: TeachingLaserPickerState())
            let items = picker.toolItems
            let hidden = items.compactMap { ($0 as? PKToolPickerInkingItem)?.inkingTool.inkType }
                .contains { TeachingDrawingTools.isHidden($0) }
            let laserFirst = items.first?.identifier == TeachingDrawingTools.laserIdentifier
            let drawingSelected = picker.selectedToolItemIdentifier != TeachingDrawingTools.laserIdentifier
            result.text = !hidden && laserFirst && drawingSelected ? "teaching-tools" : "FAIL: teaching picker tools"
            return
        }
        if ProcessInfo.processInfo.arguments.contains(where: { ["print-probe", "log-probe", "board-probe"].contains($0) }) {
            try await prepareClassroomDialogs(session: session, tutorID: tutorID, store: store)
            return
        }
        let zoom = ProcessInfo.processInfo.arguments.contains("zoom-probe")
        let bytes = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 600, height: 800)).pdfData { context in
            context.beginPage()
            UIColor.white.setFill(); context.cgContext.fill(CGRect(x: 0, y: 0, width: 600, height: 800))
            ("Classroom worksheet" as NSString).draw(at: CGPoint(x: 40, y: 50), withAttributes: [.font: UIFont.systemFont(ofSize: 32)])
            if zoom {
                UIColor.red.setFill()
                context.cgContext.fill(CGRect(x: 180, y: 200, width: 48, height: 48))
            }
        }
        let document = try store.addLocalDocument(title: "Worksheet.pdf", to: session, pdf: bytes).resources[0].worksheet
        let pdf = PDFView(frame: CGRect(x: 0, y: 0, width: view.bounds.width, height: view.bounds.height / 2))
        self.pdf = pdf
        pdf.displayMode = .singlePageContinuous; pdf.displayDirection = .vertical
        pdf.autoScales = true; pdf.isInMarkupMode = true
        pdf.accessibilityIdentifier = "worksheet"
        view.addSubview(pdf)
        addChild(audience)
        audience.view.frame = CGRect(x: 0, y: view.bounds.height / 2, width: view.bounds.width, height: view.bounds.height / 2)
        view.addSubview(audience.view); audience.didMove(toParent: self)
        result.frame = CGRect(x: 0, y: view.bounds.height - 45, width: view.bounds.width, height: 45)
        result.backgroundColor = .white; result.text = "preparing"; result.accessibilityIdentifier = "casting-result"
        view.addSubview(result)
        ClassroomState.shared.allowWorksheet(document.id)
        let worksheet = !ProcessInfo.processInfo.arguments.contains("solutions-probe")
        let surface = PDFDocumentSurface(document: document, sessionID: session, store: store, isWorksheet: worksheet,
            laserMode: .off, onLaserMode: { [weak self] mode in
                guard let self, let coordinator = self.coordinator else { return }
                coordinator.parent.laserMode = mode
                coordinator.syncLaserPickerState()
                coordinator.updateInputMode()
            }, navigation: PDFPageNavigation(), onEdit: {}, onError: { [weak self] error in self?.result.text = "ERROR: \(error)" })
        let coordinator = surface.makeCoordinator(); self.coordinator = coordinator; coordinator.attach(pdf)
        try await Task.sleep(for: .seconds(1))
        if !zoom {
            for canvas in coordinator.canvases.values {
                canvas.drawingPolicy = .anyInput
                canvas.tool = PKInkingTool(.pen, color: .red, width: 12)
                canvas.drawingGestureRecognizer.addTarget(self, action: #selector(ink(_:)))
            }
        }
        let timer = Timer(timeInterval: 0.1, repeats: true) { [weak self] timer in
            guard let self else { timer.invalidate(); return }
            MainActor.assumeIsolated { self.sample() }
        }
        monitor = timer; RunLoop.main.add(timer, forMode: .common)
        if !worksheet {
            result.text = ClassroomState.shared.worksheet == nil ? "solutions-private" : "FAIL: solutions visible"
        } else if zoom {
            if try await prepareZoom(pdf) { result.text = "ready-for-zoom" }
        } else { result.text = "ready-for-ink" }
    }

    @objc private func ink(_ gesture: UIGestureRecognizer) {
        if gesture.state == .began { beganAt = CACurrentMediaTime() }
        if gesture.state == .ended || gesture.state == .cancelled {
            sample()
            result.text = liveInkSeen ? "ink-before-lift" : "FAIL: ink appeared only after lift"
            beganAt = nil
        }
    }

    private func sample() {
        if let pdf, let baseline = zoomBaseline, zoomGesture?.state == .changed {
            // Sample the marker while PDFKit is still handling the real pinch.
            if !liveZoomSeen, redPixels(in: pdf, scale: 0.25) > baseline.source * 5 / 4,
               redPixels(in: audience.view, scale: 0.25) > baseline.audience * 5 / 4 {
                liveZoomSeen = true
            }
            return
        }
        guard let beganAt, CACurrentMediaTime() - beganAt > 0.3,
              coordinator?.canvases.values.contains(where: { $0.drawingGestureRecognizer.state == .changed }) == true,
              let pdf else { return }
        // Observe rendered pixels while UIKit's real continuous touch is still down.
        if redPixels(in: pdf) > 100, redPixels(in: audience.view) > 100 { liveInkSeen = true }
    }

    private func image(_ target: UIView, scale: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat(); format.scale = scale
        return UIGraphicsImageRenderer(size: target.bounds.size, format: format).image { _ in
            target.drawHierarchy(in: target.bounds, afterScreenUpdates: false)
        }
    }

    private func redPixels(in target: UIView, scale: CGFloat = 1) -> Int {
        guard let image = image(target, scale: scale).cgImage else { return 0 }
        let width = image.width, height = image.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        return pixels.withUnsafeMutableBytes { buffer in
            guard let graphics = CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return 0 }
            graphics.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            let bytes = buffer.bindMemory(to: UInt8.self)
            return stride(from: 0, to: bytes.count, by: 4).reduce(0) { count, index in
                count + (bytes[index] > 180 && bytes[index + 1] < 100 && bytes[index + 2] < 100 ? 1 : 0)
            }
        }
    }

    private func prepareZoom(_ pdf: PDFView) async throws -> Bool {
        // The PDF can appear before SwiftUI mounts and paints the audience worksheet.
        let deadline = CACurrentMediaTime() + 15
        while CACurrentMediaTime() < deadline {
            let audiencePixels = redPixels(in: audience.view, scale: 0.25)
            if audiencePixels > 25 {
                let sourcePixels = redPixels(in: pdf, scale: 0.25)
                if sourcePixels > 25 {
                    zoomBaseline = (sourcePixels, audiencePixels)
                    let pinch = UIPinchGestureRecognizer(target: self, action: #selector(finishZoom(_:)))
                    pinch.delegate = self
                    pdf.addGestureRecognizer(pinch)
                    zoomGesture = pinch
                    return true
                }
            }
            try await Task.sleep(for: .milliseconds(100))
        }
        result.text = "FAIL: initial cast worksheet did not render"
        return false
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        // Observe the pinch without competing with PDFKit's zoom recognizer.
        gestureRecognizer === zoomGesture
    }

    @objc private func finishZoom(_ gesture: UIPinchGestureRecognizer) {
        if gesture.state == .ended || gesture.state == .cancelled {
            result.text = liveZoomSeen ? "zoom-during-gesture" : "FAIL: cast froze during gesture"
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        monitor?.invalidate(); coordinator?.stop(); ClassroomState.shared.clear()
        if let root { try? FileManager.default.removeItem(at: root) }
    }

    private func prepareClassroomDialogs(session: UUID, tutorID: UUID, store: LessonStore) async throws {
        let bytes = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 600, height: 800)).pdfData { context in
            context.beginPage()
            UIColor.white.setFill(); context.cgContext.fill(CGRect(x: 0, y: 0, width: 600, height: 800))
            UIColor.red.setFill()
            context.cgContext.fill(CGRect(x: 180, y: 200, width: 80, height: 80))
            ("Classroom worksheet" as NSString).draw(at: CGPoint(x: 40, y: 50), withAttributes: [.font: UIFont.systemFont(ofSize: 32)])
        }
        let record = try store.addLocalDocument(title: "Worksheet.pdf", to: session, pdf: bytes)
        let item = record.resources[0]
        let document = item.worksheet
        let pdf = PDFView(frame: CGRect(x: 0, y: 0, width: view.bounds.width, height: view.bounds.height / 2))
        self.pdf = pdf
        pdf.displayMode = .singlePageContinuous; pdf.displayDirection = .vertical
        pdf.autoScales = true; pdf.isInMarkupMode = true
        view.addSubview(pdf)
        addChild(audience)
        audience.view.frame = CGRect(x: 0, y: view.bounds.height / 2, width: view.bounds.width, height: view.bounds.height / 2)
        view.addSubview(audience.view); audience.didMove(toParent: self)
        result.frame = CGRect(x: 0, y: view.bounds.height - 45, width: view.bounds.width, height: 45)
        result.backgroundColor = .white; result.text = "preparing"; result.accessibilityIdentifier = "casting-result"
        view.addSubview(result)

        let teachingSession = TeachingSession(
            id: session, title: "Year 10 Maths", classroomTitle: "SESSION-HOME-CAST",
            kind: "lesson", subjectID: nil, subjectName: nil,
            startAt: Date(), endAt: Date().addingTimeInterval(3600), room: "A1",
            students: [], staff: [], parents: [], logged: false
        )
        model.profile = TutorProfile(id: tutorID, userID: UUID(), name: "Tutor", canSubmitLogs: true)
        model.sessions = [teachingSession]
        model.selectedSessionID = session
        model.lesson = record
        model.activeResourceID = item.id
        let board = ProcessInfo.processInfo.arguments.contains("board-probe")
        model.viewer = !board
        if board {
            model.showLessonInformation()
            try await Task.sleep(for: .seconds(1))
            result.text = ClassroomState.shared.worksheet == nil && ClassroomState.shared.lesson?.title == "SESSION-HOME-CAST"
                ? "board-shows-session"
                : "FAIL: board view did not show session information"
            return
        }

        ClassroomState.shared.allowWorksheet(document.id)
        let surface = PDFDocumentSurface(document: document, sessionID: session, store: store, isWorksheet: true,
            laserMode: .off, onLaserMode: { [weak self] mode in
                guard let self, let coordinator = self.coordinator else { return }
                coordinator.parent.laserMode = mode
                coordinator.syncLaserPickerState()
                coordinator.updateInputMode()
            }, navigation: PDFPageNavigation(), onEdit: {}, onError: { [weak self] error in self?.result.text = "ERROR: \(error)" })
        let coordinator = surface.makeCoordinator(); self.coordinator = coordinator; coordinator.attach(pdf)
        let deadline = CACurrentMediaTime() + 15
        while CACurrentMediaTime() < deadline {
            if ClassroomState.shared.worksheet != nil, redPixels(in: audience.view, scale: 0.25) > 25 { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        guard ClassroomState.shared.worksheet != nil, redPixels(in: audience.view, scale: 0.25) > 25 else {
            result.text = "FAIL: initial cast worksheet did not render"
            return
        }
        if ProcessInfo.processInfo.arguments.contains("log-probe") {
            model.showLessonInformation()
        } else {
            model.presentPrint(document)
        }
        try await Task.sleep(for: .seconds(1))
        if !keptAnnotatedCast() {
            result.text = ProcessInfo.processInfo.arguments.contains("log-probe")
                ? "FAIL: tutor log dialog hid annotated cast and showed session name"
                : "FAIL: print dialog hid annotated cast and showed session name"
            return
        }
        model.allowActiveWorksheet()
        try await Task.sleep(for: .seconds(1))
        result.text = keptAnnotatedCast()
            ? "dialogs-kept-annotated-cast"
            : "FAIL: dismissing the dialog hid annotated cast and showed session name"
    }

    private func keptAnnotatedCast() -> Bool {
        ClassroomState.shared.worksheet != nil && redPixels(in: audience.view, scale: 0.25) > 25
    }
}
