module.exports = async (h) => {
	h.note(await h.js(`(()=>({tl:Object.keys(__animator.timeline),graph:Object.keys(__animator.graph),screen:__animator.screenOf("RightArm"),ids:Object.keys(__animator.store.doc.tracks)}))()`));
	for (const p of ["Torso","RightShoulder","Right Arm","Head","Neck","RootJoint"]) h.note([p, await h.js(`(()=>{try{return __animator.screenOf(${JSON.stringify(p)})}catch(e){return String(e)}})()`)]);
	await h.store(`s.setSelection({keys:[],layer:"RightShoulder",props:[]})`); await h.nap(200);
	h.note(await h.js(`(()=>({giz:__animator.gizmo(),hx:__animator.gizmoHandle("x"),hz:__animator.gizmoHandle("z")}))()`));
	h.note(await h.js(`document.getElementById("bottom").innerHTML.replace(/<svg.*?<\\/svg>/gs,"SVG").slice(0,6000)`));
	h.note(await h.js(`JSON.stringify(__animator.store.doc).slice(0,900)`));
};
