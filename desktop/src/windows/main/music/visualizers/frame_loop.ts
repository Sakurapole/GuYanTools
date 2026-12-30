/** One requestAnimationFrame loop with an explicit disposer. */
export function createFrameLoop(render: (now: number) => void): () => void {
  let frame: number | undefined;
  let active = true;
  const tick = (now: number) => {
    if (!active) return;
    render(now);
    if (active) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => {
    active = false;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
}
