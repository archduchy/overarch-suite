// node tools/tests/lib-side-files.cjs <folder> : "Built Crane.gltf" with its .bin, and "Built Crate.obj" with its .mtl and picture, for tools/try-build.ps1.
const fs = require("fs"), path = require("path"), M = require("./lib-models.cjs"), dir = process.argv[2];
if (require.main === module) (async () => {
	const G = await import("../../app/out/shared/glb.mjs"), put = (n, b) => fs.writeFileSync(path.join(dir, n), b);
	fs.mkdirSync(dir, { recursive: true });
	const { json, bin } = G.splitGlb(M.chain({ n: 3, len: 1, side: .3 }));
	put("Built Crane.gltf", JSON.stringify({ ...json, buffers: [{ byteLength: json.buffers[0].byteLength, uri: "Built%20Crane.bin" }] })); put("Built Crane.bin", bin);
	put("Built Crate.obj", "# from C:\\models\\\nmtllib Built Crate.mtl\nv -1 0 -1\nv 1 0 -1\nv 1 2 -1\nv -1 2 -1\nv -1 0 1\nv 1 0 1\nv 1 2 1\nv -1 2 1\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl Wood\nf 4/4 3/3 2/2 1/1\nf 5/1 6/2 7/3 8/4\nf 1/1 2/2 6/3 5/4\nf 3/1 4/2 8/3 7/4\nf 2/1 3/2 7/3 6/4\nf 1/1 5/2 8/3 4/4\n");
	put("Built Crate.mtl", "newmtl Wood\nKd 1 1 1\nmap_Kd wood.png\n"); put("wood.png", M.png(16, 16, (x, y) => (x + y) % 8 < 4 ? [190, 130, 70, 255] : [140, 90, 45, 255]));
})().catch((e) => { console.error(e); process.exit(1); });
