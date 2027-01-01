// Works out the spectrogram's tiles and the repair's steps beside the window (shared/sound-more/repair-desk.mjs). Between two pieces of work it looks for messages, so a tile in sight never waits for a long step.
import { Desk } from "../../../shared/sound-more/repair-desk.mjs";

const desk = new Desk((d, list = []) => postMessage(d, list)), turn = new MessageChannel(); let going = false;
turn.port1.onmessage = () => { going = false; try { if (desk.work()) go(); } catch (e) { wrong(e); } };
const go = () => { if (!going) { going = true; turn.port2.postMessage(0); } }, wrong = (e) => postMessage({ do: "fault", why: e.message, stack: e.stack });
onmessage = ({ data }) => { try { desk.take(data); if (desk.busy) go(); } catch (e) { wrong(e); } };
postMessage({ do: "hello" });
