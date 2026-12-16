export type UcatCastQuestion = {
  prompt: string;
  options: readonly string[];
};

export type UcatCastInk = {
  color: string;
  width: number;
  points: readonly { x: number; y: number }[];
};

export function drawUcatCast(canvas: HTMLCanvasElement, question: UcatCastQuestion, ink: readonly UcatCastInk[]) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Cast canvas is unavailable");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#111827";
  context.font = "24px sans-serif";
  context.textBaseline = "top";
  const maxWidth = canvas.width - 80;
  let y = 40;
  const drawText = (text: string) => {
    let line = "";
    for (const word of text.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && context.measureText(next).width > maxWidth) {
        context.fillText(line, 40, y, maxWidth);
        y += 32;
        line = word;
      } else line = next;
    }
    if (line) { context.fillText(line, 40, y, maxWidth); y += 32; }
  };
  drawText(question.prompt);
  y += 16;
  question.options.forEach((option, index) => { drawText(`${String.fromCharCode(65 + index)}. ${option}`); y += 8; });
  for (const stroke of ink) {
    if (!stroke.points.length) continue;
    context.beginPath();
    context.strokeStyle = stroke.color;
    context.lineWidth = stroke.width;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.moveTo(stroke.points[0].x, stroke.points[0].y);
    for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y);
    context.stroke();
  }
}
