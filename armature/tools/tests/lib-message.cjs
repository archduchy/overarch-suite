// The message about a file that can't be opened: it says it plainly, its tooltip keeps the exact fault, and Close is the way out without the list of backups.
exports.DAMAGED = /is damaged and can't be read\./;
exports.NEWER = /was made with a newer Armature\. Update Armature to open it\./;
/** look(): { text, fault } of the message on the screen, null without one. close(): Close is pressed; whether no window is left. */
exports.messageOf = (h) => ({
	look: () => h.js(`(()=>{const d=document.querySelector(".modal");return d&&{text:d.innerText.replace(/\\s+/g," "),fault:[d,...d.querySelectorAll("[title]")].map(x=>x.title).filter(Boolean).join(" ")}})()`),
	async close() { await h.press('[data-message="Close"]'); await h.nap(80); return !(await h.modal()).length; },
});
