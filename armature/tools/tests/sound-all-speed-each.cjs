// How many times as fast as it plays 30 tracks are mixed with one effect each, every kind by itself. Plain node, no window: `node tools/tests/sound-all-speed-each.cjs`.
const speed = require("./sound-all-speed.cjs");
module.exports = speed.each;
if (require.main === module) speed.alone(true);
