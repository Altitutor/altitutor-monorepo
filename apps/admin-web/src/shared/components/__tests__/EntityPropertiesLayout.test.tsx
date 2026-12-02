import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EntityPropertiesLayout, EntityPropertiesToggle } from "../EntityPropertiesLayout";

it("reveals the narrow properties drawer when an edit action starts", async () => {
  const originalObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const bounds = jest
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue({
      x: 0,
      y: 0,
      width: 850,
      height: 900,
      top: 0,
      left: 0,
      right: 850,
      bottom: 900,
      toJSON: () => ({}),
    });
  function Fixture() {
    const [editing, setEditing] = useState(false);
    return (
      <EntityPropertiesLayout
        id="person-properties"
        editing={editing}
        sidebar={
          <label>
            First name
            <input />
          </label>
        }
      >
        <button onClick={() => setEditing(true)}>Edit person</button>
      </EntityPropertiesLayout>
    );
  }
  try {
    render(<Fixture />);
    expect(
      screen.queryByRole("dialog", { name: "Right sidebar" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit person" }));
    expect(
      await screen.findByRole("dialog", { name: "Right sidebar" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First name" })).toBeVisible();
  } finally {
    bounds.mockRestore();
    globalThis.ResizeObserver = originalObserver;
  }
});

it("keeps a wide collapsible sidebar closed until toggled", async () => {
  const originalObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const bounds = jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, width: 1300, height: 800, top: 0, left: 0, right: 1300, bottom: 800, toJSON: () => ({}),
  });
  try {
    render(
      <EntityPropertiesLayout id="workbook-properties" collapsedByDefault sidebar={<p>Workbook details</p>}>
        <EntityPropertiesToggle />
        <p>Workbook grid</p>
      </EntityPropertiesLayout>,
    );
    const toggle = screen.getByRole("button", { name: "Right sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("complementary", { name: "Properties" })).not.toBeInTheDocument();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("complementary", { name: "Properties" })).toHaveTextContent("Workbook details");
    expect(screen.getByText("Workbook grid")).toBeVisible();
    await userEvent.click(toggle);
    expect(screen.queryByRole("complementary", { name: "Properties" })).not.toBeInTheDocument();
  } finally {
    bounds.mockRestore();
    globalThis.ResizeObserver = originalObserver;
  }
});
