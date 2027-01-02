// The page at exactly the size asked for. setContentSize still counts a frame round the window, which has none that one sees: the page came out 16 wider (1296 for 1280), and the least size of the
// window stopped it at 816. So the least size is lifted here (the tests look at smaller pages too, as on an enlarged screen), and the size is set, read and corrected. What isn't reached is an error.
module.exports = (h) => async (w, t) => {
	h.win.setMinimumSize(1, 1); let ask = [w, t], got = null; const is = () => got[0] === w && got[1] === t;
	for (let i = 0; i < 3; i++) { h.win.setContentSize(...ask); await h.nap(250); got = await h.js("[innerWidth,innerHeight]"); if (is()) break; ask = [ask[0] + w - got[0], ask[1] + t - got[1]]; }
	await h.nap(250); got = await h.js("[innerWidth,innerHeight]"); if (!is()) throw new Error(`the page is ${got.join(" x ")}, asked for ${w} x ${t}`);
};
