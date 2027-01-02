import UIKit
import PencilKit

@MainActor
final class TeachingLaserPickerState {
    var mode: TeachingLaserMode = .off
    var onChange: @MainActor (TeachingLaserMode) -> Void = { _ in }
}

@MainActor
enum TeachingDrawingTools {
    static let laserIdentifier = "com.altitutor.teaching.laser"
    /// Ticket names map to PencilKit inks: coloring pencil, crayon, felt tip, brush pen,
    /// and the watercolor/calligraphy pens (fountain pen plus the iPadOS 26 reed pen).
    static func isHidden(_ ink: PKInkingTool.InkType) -> Bool {
        switch ink {
        case .pencil, .crayon, .marker, .watercolor, .fountainPen, .reed: true
        default: false
        }
    }

    static func makePicker(state: TeachingLaserPickerState) -> PKToolPicker {
        let picker = PKToolPicker(toolItems: items(defaults: PKToolPicker.defaultToolItems, state: state))
        picker.stateAutosaveName = "com.altitutor.teaching.pencil-tools"
        // Laser is first in the palette, but a new picker must keep a drawing tool selected.
        if picker.selectedToolItemIdentifier == laserIdentifier { selectPen(on: picker) }
        return picker
    }

    static func selectPen(on picker: PKToolPicker) {
        guard let pen = picker.toolItems.compactMap({ $0 as? PKToolPickerInkingItem }).first(where: { $0.inkingTool.inkType == .pen }) else { return }
        picker.selectedToolItemIdentifier = pen.identifier
    }

    static func items(defaults: [PKToolPickerItem], state: TeachingLaserPickerState) -> [PKToolPickerItem] {
        let kept = defaults.filter { item in
            guard let ink = item as? PKToolPickerInkingItem else { return true }
            return !isHidden(ink.inkingTool.inkType)
        }
        return [laserItem(state: state)] + kept
    }

    private static func laserItem(state: TeachingLaserPickerState) -> PKToolPickerCustomItem {
        var configuration = PKToolPickerCustomItem.Configuration(identifier: laserIdentifier, name: "Laser")
        configuration.allowsColorSelection = false
        configuration.toolAttributeControls = []
        configuration.imageProvider = { _ in
            let image = laserImage()
            image.accessibilityLabel = "Laser pointer"
            return image
        }
        configuration.viewControllerProvider = { _ in
            LaserModeController(mode: state.mode == .trail ? .trail : .dot) { state.onChange($0) }
        }
        return PKToolPickerCustomItem(configuration: configuration)
    }

    private static func laserImage() -> UIImage {
        let size = CGSize(width: 44, height: 160)
        let format = UIGraphicsImageRendererFormat(); format.opaque = false
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            let symbol = UIImage(systemName: "dot.scope", withConfiguration: UIImage.SymbolConfiguration(pointSize: 26, weight: .regular))?
                .withTintColor(.systemRed, renderingMode: .alwaysOriginal)
            guard let symbol else { return }
            symbol.draw(at: CGPoint(x: (size.width - symbol.size.width) / 2, y: 18))
        }
    }
}

@MainActor
private final class LaserModeController: UIViewController {
    private var mode: TeachingLaserMode
    private let choose: @MainActor (TeachingLaserMode) -> Void
    private var buttons: [TeachingLaserMode: UIButton] = [:]
    init(mode: TeachingLaserMode, choose: @escaping @MainActor (TeachingLaserMode) -> Void) {
        self.mode = mode
        self.choose = choose
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 8
        stack.distribution = .fillEqually
        for option in [TeachingLaserMode.dot, .trail] {
            let button = UIButton(type: .system)
            button.setTitle(option.label, for: .normal)
            button.accessibilityLabel = "Laser \(option.label)"
            button.addAction(UIAction { [weak self] _ in self?.select(option) }, for: .touchUpInside)
            buttons[option] = button
            stack.addArrangedSubview(button)
        }
        view.addSubview(stack)
        stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -8),
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            stack.heightAnchor.constraint(equalToConstant: 36)
        ])
        preferredContentSize = CGSize(width: 220, height: 52)
        refresh()
    }

    private func select(_ option: TeachingLaserMode) {
        mode = option
        choose(option)
        refresh()
    }

    private func refresh() {
        for (option, button) in buttons {
            let selected = option == mode
            button.tintColor = selected ? .systemRed : .label
            button.accessibilityTraits = selected ? [.button, .selected] : .button
        }
    }
}
