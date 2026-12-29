// What the app writes for a 2D project with pictures and for scenes, without the dates. Run it on two versions (suite.sh takes the app's folder) and compare the notes: they must be the same.
module.exports = async (h) => {
	const D = require("../tests/lib-draw.cjs")(h), { fs, path } = h, print = (f) => D.print(Buffer.from(fs.readFileSync(f, "utf8").replace(/"(modified|created)": "[^"]*"/g, "")));
	const png = D.quarters(40, 20), id = D.print(png), f = D.put("Old", D.text("Old", [D.layer("p1", id, 40, 20), D.layer("p2", id, 40, 20, { parent: { layer: "p1" }, visible: false })], { statics: { "p1.position.x": 50, "p2.opacity": 40 }, tracks: { "p1.rotation": [D.K(0, 0), D.K(1, 90, D.B)] } }), { [`${id}.png`]: png });
	await D.load(f); await h.store(`s.apply(d=>({...d,comp:{...d.comp,loop:true}}),"x")`); await D.save(); h.note("SAME project " + print(f));
	await D.project("Made", 320, 180, { background: "#123456", rate: 24 }); await D.bring(D.pic("quarters.png", png)); await D.statics({ "p1.position.x": 12.5, "p1.scale.x": 2 }); await D.save(); h.note("SAME made " + print(path.join(D.dir, "Made", "Made.r6draw")));
	await D.newScene("Room"); await h.press("[data-action=new-box]"); await D.save(); h.note("SAME scene with a box " + print(path.join(D.dir, "Room", "Room.r6scene"))); await D.newScene("Bare"); await h.store(`s.apply(d=>({...d,comp:{...d.comp,loop:true}}),"x")`); await D.save(); h.note("SAME bare scene " + print(path.join(D.dir, "Bare", "Bare.r6scene")));
	h.check("written", true); // animations: tools/tests/same-files.cjs
};
