/**
 * The moving ground behind the update ring: a few dozen specks whose motion
 * says what the stage is doing (arriving, circling, held still, swapping,
 * waiting, beating, bursting). Decoration only: everything it says is also
 * said in words, and it is not drawn at all with reduced motion.
 */
export type FieldMode = 'idle' | 'inflow' | 'orbit' | 'still' | 'swap' | 'drift' | 'pulse' | 'burst' | 'fall';

interface Speck { x: number; y: number; vx: number; vy: number; size: number; spin: 1 | -1; lane: number }

const COUNT = 64;

/** Starts drawing; `mode` and `ring` (centre and radius in CSS pixels) are read every frame. Returns the stop. */
export function startField(canvas: HTMLCanvasElement, mode: () => FieldMode, ring: () => { x: number; y: number; r: number }): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof window.requestAnimationFrame !== 'function') return () => {};
  const specks: Speck[] = [];
  let frame = 0, last = performance.now(), was: FieldMode | null = null, since = last;
  let ink = { main: '', good: '', dim: '' };

  const place = (s: Speck, w: number, h: number, c: { x: number; y: number; r: number }, far: boolean) => {
    const angle = Math.random() * Math.PI * 2;
    const reach = far ? Math.max(w, h) * (0.45 + Math.random() * 0.2) : c.r * (1.2 + Math.random() * 1.6);
    s.x = c.x + Math.cos(angle) * reach; s.y = c.y + Math.sin(angle) * reach * (far ? 0.6 : 0.8);
    s.vx = 0; s.vy = 0;
  };

  const draw = (now: number) => {
    frame = window.requestAnimationFrame(draw);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const scale = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
      canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    }
    const c = ring();
    const at = mode();
    if (!specks.length) {
      for (let i = 0; i < COUNT; i++) {
        const s: Speck = { x: 0, y: 0, vx: 0, vy: 0, size: 1.2 + Math.random() * 2.2, spin: i % 2 ? 1 : -1, lane: Math.random() };
        place(s, w, h, c, false); specks.push(s);
      }
    }
    if (at !== was) {
      const style = getComputedStyle(canvas);
      ink = { main: style.getPropertyValue('--primary').trim(), good: style.getPropertyValue('--success').trim(), dim: style.getPropertyValue('--text-secondary').trim() };
      if (at === 'burst') {
        for (const s of specks) {
          const angle = Math.random() * Math.PI * 2, push = 260 + Math.random() * 420;
          s.x = c.x + Math.cos(angle) * c.r; s.y = c.y + Math.sin(angle) * c.r;
          s.vx = Math.cos(angle) * push; s.vy = Math.sin(angle) * push;
        }
      }
      was = at; since = now;
    }
    const age = (now - since) / 1000;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.strokeStyle = at === 'burst' ? ink.good : at === 'fall' ? ink.dim : ink.main;
    const fade = at === 'burst' ? Math.max(0, 1 - age / 1.5) : at === 'fall' ? Math.max(0, 1 - age / 1.2) : 1;
    const base = at === 'drift' ? 0.22 : at === 'still' ? 0.3 + 0.5 * Math.max(0, 1 - age * 3) : at === 'pulse' ? 0.35 + 0.3 * Math.max(0, Math.sin(now / 1000 * 5.7)) : 0.5;

    for (const s of specks) {
      const dx = s.x - c.x, dy = s.y - c.y, d = Math.hypot(dx, dy) || 1;
      const ux = dx / d, uy = dy / d, tx = -uy * s.spin, ty = ux * s.spin;
      let wx = 0, wy = 0, grip = 4;
      if (at === 'idle') { wx = tx * 14; wy = ty * 14; }
      else if (at === 'inflow') { const speed = 150 + s.size * 40; wx = -ux * speed; wy = -uy * speed; if (d < c.r * 1.04) place(s, w, h, c, true); }
      else if (at === 'orbit') { const pull = (c.r * (1.22 + s.lane * 0.3) - d) * 3; wx = -uy * 110 + ux * pull; wy = ux * 110 + uy * pull; }
      else if (at === 'swap') { const pull = (c.r * (s.spin > 0 ? 1.2 : 1.48) - d) * 4; wx = tx * 260 + ux * pull; wy = ty * 260 + uy * pull; grip = 6; }
      else if (at === 'drift') { wx = tx * 9 + ux * 5; wy = ty * 9 + uy * 5; grip = 1.5; }
      else if (at === 'pulse') { const beat = Math.sin(now / 1000 * 5.7 - d * 0.02) * 70; wx = ux * beat + tx * 18; wy = uy * beat + ty * 18; }
      else if (at === 'burst') { grip = 1.6; }
      else if (at === 'fall') { wy = 150; grip = 1.2; }
      s.vx += (wx - s.vx) * Math.min(1, grip * dt); s.vy += (wy - s.vy) * Math.min(1, grip * dt);
      s.x += s.vx * dt; s.y += s.vy * dt;
      // Nothing crosses the ring's inside, where the stage's own picture is.
      if (at !== 'burst' && at !== 'inflow' && d < c.r * 1.08) { s.x = c.x + ux * c.r * 1.08; s.y = c.y + uy * c.r * 1.08; }
      const edge = Math.min(1, Math.max(0, (Math.min(s.x, w - s.x, s.y, h - s.y) + 10) / 40));
      ctx.globalAlpha = base * fade * edge * (0.55 + s.lane * 0.45);
      ctx.lineWidth = s.size;
      ctx.beginPath(); ctx.moveTo(s.x - s.vx * 0.06, s.y - s.vy * 0.06); ctx.lineTo(s.x + 0.01, s.y + 0.01); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
  frame = window.requestAnimationFrame(draw);
  return () => window.cancelAnimationFrame(frame);
}
