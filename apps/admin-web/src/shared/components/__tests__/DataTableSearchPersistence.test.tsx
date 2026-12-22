import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DataTableToolbar } from "@altitutor/ui";

function toolbar(search: string, onSearchChange = (_value: string) => {}) {
  return (
    <DataTableToolbar
      state={{
        search,
        filters: {},
        sortBy: null,
        sortDirection: "asc",
        groupBy: null,
        page: 1,
        pageSize: 50,
        visibleColumns: [],
      }}
      onSearchChange={onSearchChange}
      onFiltersChange={() => {}}
      onSortChange={() => {}}
      onGroupByChange={() => {}}
      onVisibleColumnsChange={() => {}}
      onQuickFilterApply={() => {}}
      onReset={() => {}}
      hideViews
    />
  );
}

it("keeps an active search visible after focus moves outside the toolbar", async () => {
  const user = userEvent.setup();
  render(
    <>
      {toolbar("Hannah")}
      <button type="button">Outside</button>
    </>,
  );
  await user.click(screen.getByRole("button", { name: "Outside" }));
  expect(screen.getByRole("textbox", { name: "Search records" })).toHaveValue(
    "Hannah",
  );
});

it("cancels pending typing and does not echo stale search when navigation resets it", () => {
  jest.useFakeTimers();
  try {
    const onSearchChange = jest.fn();
    const { rerender } = render(toolbar("Hannah", onSearchChange));
    fireEvent.change(screen.getByRole("textbox", { name: "Search records" }), {
      target: { value: "Hannah L" },
    });

    rerender(toolbar("", onSearchChange));
    act(() => jest.advanceTimersByTime(300));
    expect(onSearchChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Search records" })).toBeNull();

    rerender(toolbar("Sam", onSearchChange));
    fireEvent.change(screen.getByRole("textbox", { name: "Search records" }), {
      target: { value: "Samuel" },
    });
    act(() => jest.advanceTimersByTime(299));
    expect(onSearchChange).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1));
    expect(onSearchChange.mock.calls).toEqual([["Samuel"]]);

    fireEvent.change(screen.getByRole("textbox", { name: "Search records" }), {
      target: { value: "Samuel L" },
    });
    rerender(toolbar("Samuel", onSearchChange));
    expect(screen.getByRole("textbox", { name: "Search records" })).toHaveValue("Samuel L");
    act(() => jest.advanceTimersByTime(300));
    expect(onSearchChange.mock.calls).toEqual([["Samuel"], ["Samuel L"]]);
  } finally {
    jest.useRealTimers();
  }
});
