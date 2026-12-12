import { fireEvent, render, screen } from "@testing-library/react";
import { EmailBody } from "../EmailBodyEditor";

it("shows the full message height rather than capping it at an internally scrolling card", () => {
  render(<EmailBody html="<p>Long email</p>" text="Long email" />);
  const frame = screen.getByTitle("Email content") as HTMLIFrameElement;
  Object.defineProperty(frame.contentDocument!.body, "scrollHeight", {
    value: 6500,
    configurable: true,
  });
  fireEvent.load(frame);
  expect(frame).toHaveStyle({ height: "6500px" });
});

it("opens received web links with no opener or referrer and leaves other schemes alone", () => {
  const open = jest.spyOn(window, "open").mockImplementation(() => null);
  const forwarded = jest.fn();
  const html =
    '<a href="https://example.test/help">Help</a>' +
    '<a class="button" href="http://example.test/book"><span>Book</span></a>' +
    '<a href="//example.test/relative">Protocol-relative link</a>' +
    '<a href="mailto:hello@example.test">Email</a>' +
    '<a href="#more">On this page</a>' +
    '<a href="javascript:void(0)">Script</a>';
  render(
    <div onKeyDown={forwarded}>
      <EmailBody html={html} text="" openWebLinksInNewTab />
    </div>,
  );
  const frame = screen.getByTitle("Email content") as HTMLIFrameElement;
  const doc = frame.contentDocument!;
  doc.body.innerHTML = html;
  fireEvent.load(frame);
  const links = doc.querySelectorAll("a");
  expect(fireEvent.click(links[0])).toBe(false);
  expect(
    fireEvent(
      links[0],
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    ),
  ).toBe(false);
  expect(fireEvent.keyDown(links[1], { key: "Enter" })).toBe(true);
  expect(forwarded).not.toHaveBeenCalled();
  expect(fireEvent.click(links[1].firstElementChild!, { detail: 0 })).toBe(false);
  expect(fireEvent.click(links[2])).toBe(false);
  for (const link of [...links].slice(3)) {
    expect(fireEvent.click(link)).toBe(true);
  }
  expect(open.mock.calls).toEqual([
    ["https://example.test/help", "_blank", "noopener,noreferrer"],
    ["https://example.test/help", "_blank", "noopener,noreferrer"],
    ["http://example.test/book", "_blank", "noopener,noreferrer"],
    [new URL("//example.test/relative", doc.baseURI).href, "_blank", "noopener,noreferrer"],
  ]);
  expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
  expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  open.mockRestore();
});

it("uses the current link policy after the message changes folders without a body reload", () => {
  const open = jest.spyOn(window, "open").mockImplementation(() => null);
  const html = '<a href="https://example.test/help">Help</a>';
  const { rerender } = render(<EmailBody html={html} text="" />);
  const frame = screen.getByTitle("Email content") as HTMLIFrameElement;
  frame.contentDocument!.body.innerHTML = html;
  fireEvent.load(frame);
  const link = frame.contentDocument!.querySelector("a")!;
  rerender(<EmailBody html={html} text="" openWebLinksInNewTab />);
  expect(fireEvent.click(link)).toBe(false);
  rerender(<EmailBody html={html} text="" />);
  expect(fireEvent.click(link)).toBe(true);
  expect(open).toHaveBeenCalledTimes(1);
  open.mockRestore();
});

it("keeps Outlook quoted history collapsed until explicitly expanded", async () => {
  render(
    <EmailBody
      html={
        '<p>Latest note</p><div id="divRplyFwdMsg">From: previous sender</div><p>Old email body</p>'
      }
      text="Latest note"
    />,
  );
  await screen.findByRole("button", { name: "Show quoted history" });
  expect(screen.getByTitle("Email content").getAttribute("srcdoc")).toContain(
    "Latest note",
  );
  expect(
    screen.getByTitle("Email content").getAttribute("srcdoc"),
  ).not.toContain("Old email body");
  expect(screen.queryByTitle("Quoted email history")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show quoted history" }));
  expect(
    screen.getByTitle("Quoted email history").getAttribute("srcdoc"),
  ).toContain("Old email body");
});
it("does not forward shortcuts typed into fields inside received HTML", () => {
  const forwarded = jest.fn();
  render(
    <div onKeyDown={forwarded}>
      <EmailBody html='<input aria-label="Embedded field" />' text="" />
    </div>,
  );
  const frame = screen.getByTitle("Email content") as HTMLIFrameElement;
  frame.contentDocument!.body.innerHTML =
    '<input aria-label="Embedded field" />';
  fireEvent.load(frame);
  fireEvent.keyDown(frame.contentDocument!.querySelector("input")!, {
    key: "Backspace",
  });
  expect(forwarded).not.toHaveBeenCalled();
  fireEvent.keyDown(frame.contentDocument!.body, { key: "r" });
  expect(forwarded).toHaveBeenCalledTimes(1);
});

it('forwards every global navigation letter and Option modifiers from the HTML reader',()=>{
 const keys:string[]=[];
 render(<div onKeyDown={event=>keys.push(`${event.key}:${event.altKey}`)}><EmailBody html="<p>Reader</p>" text=""/></div>);
 const frame=screen.getByTitle('Email content') as HTMLIFrameElement;
 fireEvent.load(frame);
 for(const key of ['g','d','e','h','b'])fireEvent.keyDown(frame.contentDocument!.body,{key});
 fireEvent.keyDown(frame.contentDocument!.body,{key:'ƒ',code:'KeyF',altKey:true});
 expect(keys).toEqual(['g:false','d:false','e:false','h:false','b:false','ƒ:true']);
});
