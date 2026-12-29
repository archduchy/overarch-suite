module.exports = async (h) => {
	const s = await h.st();
	h.note(s);
	h.note(await h.js(`(()=>({w:innerWidth,h:innerHeight,vis:document.visibilityState,panels:[...document.querySelectorAll("#side .panel")].map(p=>p.dataset.panel+":"+p.getBoundingClientRect().height|0),menus:[...document.querySelectorAll("#menubar *")].slice(0,8).map(e=>e.className+"/"+e.textContent.slice(0,20))}))()`));
	const t = await h.mcp("tools/list");
	h.check("MCP lists tools", t.result?.tools?.length > 0, (t.result?.tools ?? []).map((x) => x.name).join(","));
	h.check("window has a page and a store", !!s.title, s.title);
	await h.shot("start");
};
