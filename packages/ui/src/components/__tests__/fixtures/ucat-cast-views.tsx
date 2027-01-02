import React, { useEffect, useRef, useState } from "react";
import type { UcatCastInk, UcatCastQuestion } from "../../ucat-cast-canvas";
import { FixtureCastTransport } from "./ucat-cast-transport";

type Tool = "pen" | "highlighter" | "eraser" | "laser";
type Point = { x: number; y: number };
const revision = { generation: 1, castRevision: 1, blockId: "current-question", presenter: "assigned-tutor" };

export function projectCastQuestion(source: unknown): UcatCastQuestion | null {
  if (!source || typeof source !== "object" || !("prompt" in source) || !("options" in source)) return null;
  if (typeof source.prompt !== "string" || !source.prompt.trim() || !Array.isArray(source.options) || !source.options.every((option) => typeof option === "string")) return null;
  return { prompt: source.prompt, options: [...source.options] };
}

export function CastFixtureViews({ question, tutorAssigned, studentEligible }: { question: unknown; tutorAssigned: boolean; studentEligible: boolean }) {
  const transport = useRef(new FixtureCastTransport()).current;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [presented, setPresented] = useState<UcatCastQuestion | null>(null);
  const [studentFrame, setStudentFrame] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [ink, setInk] = useState<UcatCastInk[]>([]);
  const drawing = useRef(false);

  useEffect(() => {
    if (!tutorAssigned || !studentEligible) {
      transport.stop();
      setPresented(null);
      setInk([]);
    }
  }, [studentEligible, transport, tutorAssigned]);
  useEffect(() => {
    if (presented && canvas.current) transport.publish(revision, canvas.current, presented, ink);
  }, [ink, presented, transport]);
  useEffect(() => () => transport.stop(), [transport]);

  function present() {
    const projection = projectCastQuestion(question);
    if (!tutorAssigned || !projection) return;
    transport.start(revision, studentEligible ? ["eligible-student"] : []);
    if (studentEligible) transport.join("eligible-student", 1, setStudentFrame);
    setInk([]);
    setPresented(projection);
  }

  function point(event: React.PointerEvent<HTMLCanvasElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * event.currentTarget.width / (bounds.width || event.currentTarget.width), y: (event.clientY - bounds.top) * event.currentTarget.height / (bounds.height || event.currentTarget.height) };
  }
  function erase(position: Point) {
    setInk((previous) => previous.filter((stroke) => !stroke.points.some((item) => Math.hypot(item.x - position.x, item.y - position.y) < 24)));
  }
  function startInk(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!presented) return;
    const position = point(event);
    drawing.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (tool === "eraser") { erase(position); return; }
    const style = tool === "highlighter" ? { color: "rgba(255, 200, 0, 0.45)", width: 20 } : tool === "laser" ? { color: "#dc2626", width: 7 } : { color: "#1d4ed8", width: 4 };
    setInk((previous) => [...previous, { ...style, points: [position] }]);
  }
  function moveInk(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const position = point(event);
    if (tool === "eraser") { erase(position); return; }
    setInk((previous) => previous.map((stroke, index) => index === previous.length - 1 ? { ...stroke, points: [...stroke.points, position] } : stroke));
  }
  function endInk() {
    if (!drawing.current) return;
    drawing.current = false;
    if (tool === "laser") setInk((previous) => previous.slice(0, -1));
  }

  return <div>
    <section aria-label="Tutor fixture">
      <h2>Tutor</h2>
      <button type="button" disabled={!tutorAssigned || !projectCastQuestion(question)} onClick={present}>Present question</button>
      {presented ? <>
        <div role="toolbar" aria-label="Cast ink">
          {(["pen", "highlighter", "eraser", "laser"] as const).map((item) => <button key={item} type="button" aria-pressed={tool === item} onClick={() => setTool(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}
        </div>
        <canvas ref={canvas} width={900} height={540} aria-label="Tutor question canvas" style={{ width: "100%", maxWidth: 900, touchAction: "none" }} onPointerDown={startInk} onPointerMove={moveInk} onPointerUp={endInk} onPointerCancel={endInk} />
      </> : null}
    </section>
    <section aria-label="Student fixture"><h2>Student</h2>{studentFrame ? <img alt="Tutor cast" src={studentFrame} style={{ width: "100%", maxWidth: 900 }} /> : <p>No tutor cast</p>}</section>
  </div>;
}
