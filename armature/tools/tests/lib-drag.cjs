// Helpers for the tests of sounds that are dragged over the timeline: a small library of Foley's kind with known sounds, and drags from its rows as the browser tells of them.
const J = JSON.stringify, fs = require("node:fs"), path = require("node:path"), RATE = 48000;
/** A WAV: silence, then from `hit` seconds on a loud tone that falls. */
const tone = (length, hit, pitch = 220) => { const n = Math.round(length * RATE), b = Buffer.alloc(44 + n * 2); b.write("RIFF"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); for (let i = Math.round(hit * RATE); i < n; i++) { const t = i / RATE - hit; b.writeInt16LE(Math.round(24000 * Math.exp(-t * 2) * Math.sin(2 * Math.PI * pitch * t)), 44 + i * 2); } return b; };
/** Before the app starts: a library with these sounds ({ name, seconds, hit }), and the note that says where it lies. */
exports.library = (dir, list) => {
	const { DatabaseSync } = require("node:sqlite"), run = fs.realpathSync(path.join(dir, "..")), base = path.join(run, "library"), profile = path.join(run, "profile"), file = path.join(base, "data", "index.db"); for (const d of [path.join(base, "data"), path.join(base, "lib"), profile]) fs.mkdirSync(d, { recursive: true });
	const db = new DatabaseSync(file); db.exec(`CREATE TABLE files(id INTEGER PRIMARY KEY, path TEXT UNIQUE COLLATE NOCASE, source TEXT, dir TEXT, name TEXT, ext TEXT, type TEXT, size INTEGER, mtime INTEGER, read INTEGER DEFAULT 0, seconds REAL, width INTEGER, height INTEGER, audio TEXT,
		title TEXT DEFAULT '', tags TEXT DEFAULT '', author TEXT DEFAULT '', url TEXT DEFAULT '', lic TEXT DEFAULT '', grp TEXT DEFAULT 'unknown', lic_from TEXT DEFAULT '', lic_note TEXT DEFAULT '', others TEXT DEFAULT '',
		gkey TEXT DEFAULT '', lead INTEGER DEFAULT 1, pic INTEGER, packpic INTEGER, sheet TEXT DEFAULT '', hidden INTEGER DEFAULT 0, seen INTEGER DEFAULT 0);
		CREATE INDEX f_type ON files(hidden, lead, type); CREATE VIRTUAL TABLE words USING fts5(title, name, tags, folder, author, tokenize='unicode61 remove_diacritics 2');`);
	list.forEach((s, i) => { const f = path.join(base, "lib", `${s.name}.wav`); fs.writeFileSync(f, tone(s.seconds, s.hit, 200 + 60 * i)); db.prepare("INSERT INTO files(id,path,name,ext,type,seconds,title,lic,grp) VALUES(?,?,?,?,?,?,?,?,?)").run(i + 1, f, `${s.name}.wav`, ".wav", "sound", s.seconds, s.name, "CC0", "cc0"); db.prepare("INSERT INTO words(rowid,title,name,tags,folder,author) VALUES(?,?,?,?,?,?)").run(i + 1, s.name, s.name, "", "", ""); });
	db.close(); const notes = path.join(profile, "sound.json"); fs.writeFileSync(notes, J({ ...fs.existsSync(notes) ? JSON.parse(fs.readFileSync(notes, "utf8")) : {}, foley: file }));
};
exports.tone = tone;
exports.page = (h) => {
	const S = "window.__animator.studio.sound", LANE = "window.__animator.studio.lane";
	/** Takes a row of the library by its name; it stays held until `let_()`. */
	const take = async (name) => { await h.until(`[...document.querySelectorAll('[data-panel="library"] [draggable=true]')].some(r=>r.querySelector(".sp-title")?.textContent===${J(name)})`, 8000); await h.js(`(()=>{const r=[...document.querySelectorAll('[data-panel="library"] [draggable=true]')].find(r=>r.querySelector(".sp-title")?.textContent===${J(name)});window.__row=r;window.__d=new DataTransfer();r.dispatchEvent(new DragEvent("dragstart",{bubbles:true,cancelable:true,dataTransfer:window.__d}))})()`); };
	const send = (type, x, y, o = {}) => h.js(`(()=>{const e=document.elementFromPoint(${x},${y});return e.dispatchEvent(new DragEvent(${J(type)},{bubbles:true,cancelable:true,dataTransfer:window.__d,clientX:${x},clientY:${y},ctrlKey:${!!o.ctrl},altKey:${!!o.alt}}))})()`);
	const over = async (x, y, o) => { await send("dragenter", x, y, o); await send("dragover", x, y, o); await h.nap(60); await send("dragover", x, y, o); await h.nap(40); };
	const end = () => h.js(`window.__row.dispatchEvent(new DragEvent("dragend",{bubbles:true,dataTransfer:window.__d}))`);
	const drop = async (x, y, o) => { await send("drop", x, y, o); await end(); };
	/** The sound of what is held has come. */
	const heard = () => h.until(`!!${S}.dragging?.audio`, 8000);
	/** What the Sound view shows of it, and what the strip under the keyframes shows. */
	const what = (from) => h.js(`(()=>{const t=${from};if(!t)return null;const f=t.sound&&t.clips.length?t.sound.files.find(f=>f.id===t.clips[0].file):null,a=f&&t.audioFor(f);return {open:!!t.open,text:t.text??null,at:t.at??null,track:t.track??null,fresh:!!t.fresh,clips:(t.clips??[]).map(c=>({at:c.at,length:c.length,track:c.track,from:c.from})),name:f?.name??null,hits:f?.hits??null,state:a?.state??null,wave:!!a?.peaks}})()`);
	const view = () => what(`${S}.view.state.ghosts?.[0]?.coming`), strip = () => what(`${LANE}.held?.show`);
	/** How many points of a canvas have the colour of a waveform inside a box on the screen. */
	const waves = (canvas, box, tint = 1) => h.js(`(()=>{const c=document.querySelector(${J(canvas)}),r=c.getBoundingClientRect(),k=c.width/r.width,s=document.createElement("canvas").getContext("2d");s.fillStyle=getComputedStyle(document.documentElement).getPropertyValue("--sv-wave-${tint}");s.fillRect(0,0,1,1);const w=s.getImageData(0,0,1,1).data,x=Math.max(0,Math.round((${box[0]}-r.left)*k)),y=Math.max(0,Math.round((${box[1]}-r.top)*k)),d=c.getContext("2d").getImageData(x,y,Math.max(1,Math.round(${box[2]}*k)),Math.max(1,Math.round(${box[3]}*k))).data;let n=0;for(let i=0;i<d.length;i+=4)if(Math.abs(d[i]-w[0])+Math.abs(d[i+1]-w[1])+Math.abs(d[i+2]-w[2])<40&&d[i+3]>200)n++;return n})()`);
	return { take, over, drop, end, send, heard, view, strip, waves, LANE };
};
