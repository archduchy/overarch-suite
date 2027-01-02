// How much one guest, and all guests together, may ask of the host. Too fast is slowed down, never thrown away.
export class Bucket {
  constructor(perSecond, burst) { this.rate = perSecond; this.burst = burst; this.left = burst; this.at = Date.now(); }
  fill() { const now = Date.now(); this.left = Math.min(this.burst, this.left + (now - this.at) * this.rate / 1000); this.at = now; }
  // Takes n and gives 0, or takes nothing and gives the milliseconds to wait. One bigger than the bucket waits for a full one.
  take(n) { this.fill(); const need = Math.min(n, this.burst); if (this.left >= need) { this.left -= n; return 0; } return Math.ceil((need - this.left) / this.rate * 1000); }
  // For work that is done already: it counts in any case, below nothing too, and whoever comes next waits for it
  owe(n) { this.fill(); this.left -= n; }
}
export const RATES = {
  guest: { bytes: [300_000, 3_000_000], steps: [3000, 12_000], messages: [120, 300] },
  guests: { bytes: [2_500_000, 10_000_000], steps: [15_000, 50_000], messages: [3000, 6000] }, // all guests of one board
  host: { bytes: [3_000_000, 30_000_000], steps: [30_000, 100_000], messages: [500, 1000] },
  whole: [0.4, 8],              // fetching the whole board
  upload: [400_000, 60_000_000], // bytes of pictures
  from: [0.2, 15],              // asking for everything since the last visit: once for each connection
  people: [2, 40],              // changing what others may do, following comments
  all: [1 / 60, 5],             // comments and chat that name @everyone
};
export const buckets = (r) => ({ bytes: new Bucket(...r.bytes), steps: new Bucket(...r.steps), messages: new Bucket(...r.messages) });
export const HOST = {
  message: 512_000,        // the largest single message the host reads at all
  peersPerBoard: 100, peers: 300, // measured, see docs/objects.md
  uploads: 12, uploadsEach: 2, slowest: 8000, slowMs: 20_000, // pictures on their way at once: all together, one person; slower than so many bytes a second is ended after slowMs
  waitingAtDoor: 60, helloMs: 8000,
  behind: 12_000_000,      // a guest who doesn't read is let go; coming back gives a fresh copy
  members: 400, joinsPerMinute: 60,
  openBoards: 30, keepOpenMs: 45_000,
  licence: 100_000,        // bytes of the licence text that guests can read
  freeDisk: 1_000_000_000, // guests' edits and pictures stop when the disk has less left
};
