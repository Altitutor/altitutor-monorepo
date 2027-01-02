import XCTest

final class CastingUITests: XCTestCase {
    @MainActor func testInkAppearsBeforeLift() {
        let app = XCUIApplication(); app.launch()
        let result = app.staticTexts["casting-result"]
        XCTAssertTrue(result.waitForExistence(timeout: 15))
        XCTAssertTrue(result.wait(for: \.label, toEqual: "ready-for-ink", timeout: 15))
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.2))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.3))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: XCUIGestureVelocity(rawValue: 100), thenHoldForDuration: 1)
        XCTAssertEqual(result.label, "ink-before-lift")
    }

    @MainActor func testZoomAppearsDuringGesture() {
        let app = XCUIApplication(); app.launchArguments = ["zoom-probe"]; app.launch()
        let result = app.staticTexts["casting-result"]
        XCTAssertTrue(result.waitForExistence(timeout: 15))
        XCTAssertTrue(result.wait(for: \.label, toEqual: "ready-for-zoom", timeout: 25), result.label)
        app.otherElements["worksheet"].pinch(withScale: 1.6, velocity: 0.2)
        XCTAssertEqual(result.label, "zoom-during-gesture")
    }

    @MainActor func testSolutionsStayPrivate() {
        let app = XCUIApplication(); app.launchArguments = ["solutions-probe"]; app.launch()
        let result = app.staticTexts["casting-result"]
        XCTAssertTrue(result.waitForExistence(timeout: 15))
        XCTAssertTrue(result.wait(for: \.label, toEqual: "solutions-private", timeout: 15), result.label)
    }

    @MainActor func testTeachingPickerShowsLaserAndHidesUnwantedInks() {
        let app = XCUIApplication(); app.launchArguments = ["tools-probe"]; app.launch()
        let result = app.staticTexts["casting-result"]
        XCTAssertTrue(result.waitForExistence(timeout: 15))
        XCTAssertTrue(result.wait(for: \.label, toEqual: "teaching-tools", timeout: 15), result.label)
    }

    @MainActor func testLaserPickerOffersDotAndTrail() {
        let app = XCUIApplication(); app.launch()
        let result = app.staticTexts["casting-result"]
        XCTAssertTrue(result.waitForExistence(timeout: 15))
        XCTAssertTrue(result.wait(for: \.label, toEqual: "ready-for-ink", timeout: 15), result.label)
        XCTAssertTrue(app.buttons["Pen"].wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertFalse(app.buttons["Pencil"].exists)
        XCTAssertFalse(app.buttons["Crayon"].exists)
        XCTAssertFalse(app.buttons["Marker"].exists)
        let laser = app.buttons["Laser pointer"]
        XCTAssertTrue(laser.waitForExistence(timeout: 5))
        laser.tap()
        XCTAssertTrue(laser.wait(for: \.isSelected, toEqual: true, timeout: 5))
        laser.tap()
        XCTAssertTrue(app.buttons["Laser Dot"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Laser Trail"].exists)
        app.buttons["Pen"].tap()
        XCTAssertTrue(app.buttons["Pen"].wait(for: \.isSelected, toEqual: true, timeout: 5))
    }

    @MainActor func testPrintDialogKeepsAnnotatedCast() {
        assertCastingResult(arguments: ["print-probe"], expected: "dialogs-kept-annotated-cast")
    }

    @MainActor func testTutorLogDialogKeepsAnnotatedCast() {
        assertCastingResult(arguments: ["log-probe"], expected: "dialogs-kept-annotated-cast")
    }

    @MainActor func testBoardViewShowsSessionInformation() {
        assertCastingResult(arguments: ["board-probe"], expected: "board-shows-session")
    }

    @MainActor private func assertCastingResult(arguments: [String], expected: String) {
        let app = XCUIApplication(); app.launchArguments = arguments; app.launch()
        let result = app.staticTexts["casting-result"]
        XCTAssertTrue(result.waitForExistence(timeout: 15))
        XCTAssertTrue(result.wait(for: \.label, toEqual: expected, timeout: 25), result.label)
    }
}
