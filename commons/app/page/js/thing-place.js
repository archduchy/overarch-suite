/* Where a box opens that belongs to a selected thing: beside it, never on it. */
import { B, S, toScreen } from './core.js';
import { selBox } from './tools.js';

const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export function clearOf(node, at) { // node: the box that has just opened, at: the button it came from
  const b = node && innerWidth > 640 && selBox()?.box; if (!b) return node; const [sx, sy] = toScreen(b.x, b.y), s = { x: B.size.left + sx - 10, y: B.size.top + sy - 10, w: b.w * B.cam.z + 20, h: b.h * B.cam.z + 20 }, r = node.getBoundingClientRect(), w = r.width, h = r.height, me = { x: r.left, y: r.top, w, h }; if (!hit(me, s)) return node;
  const n = document.querySelector('#bar').getBoundingClientRect(), bar = { x: n.left, y: n.top, w: n.width, h: n.height }, inX = (x) => Math.max(8, Math.min(x, innerWidth - w - 8)), inY = (y) => Math.max(8, Math.min(y, innerHeight - h - 8)), low = Math.max(s.y + s.h, bar.y + bar.h), high = Math.min(s.y, bar.y);
  const to = [[me.x, n.width ? bar.y - h - 8 : s.y - h - 4], [me.x, s.y + s.h + 4], [me.x, low + 6], [me.x, high - h - 6], [s.x + s.w + 6, inY(s.y)], [s.x - w - 6, inY(s.y)]].map(([x, y]) => ({ x: x === me.x ? inX(x) : x, y, w, h })).find((q) => q.x >= 8 && q.y >= 8 && q.x + w <= innerWidth - 8 && q.y + h <= innerHeight - 8 && !hit(q, s) && !(n.width && hit(q, bar)));
  if (to) { node.style.left = Math.round(to.x) + 'px'; node.style.top = Math.round(to.y) + 'px'; S.outline(node, at.getBoundingClientRect()); } return node;
}
