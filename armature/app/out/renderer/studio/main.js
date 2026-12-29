// The start of everything that lives beside the window's bundle.
import { app } from "./app.js";
import { register } from "../../shared/kinds.mjs";
import { drawing } from "./models.js";
import { objectDrawing, newObject, panelRows } from "./objects.js";
import { importModel, addModel, saved } from "./import.js";
import { exportResult } from "./export.js";
import { addPictures, arrange, askProject, importPictures, layerRow, pictureRows, savedFlat, stageSettings, warning } from "./flat-edit.js";
import { heldNow, look, ready } from "./flat-pictures.js";
import { holdsAt, stageAt } from "./flat-stage.js";
import { setSize, setTool, sizeBy, tool } from "./flat-tools.js";
import { celUnder, deleteFrame, drawCels, frameRows, holdFrame, newDrawing, newFrame, pressCel } from "./flat-cels.js";
import { forget, keptNow } from "./flat-ink.js";
import { forgetPixels, gridOf, keptPixels } from "./flat-pixels.js";
import { addColour, changeColour, coloursOf, removeColour } from "./flat-colors.js";
import { importSeries } from "./flat-series.js";
import { flatStrip } from "./shots.js";
import { recovery } from "./recovery.js";
import { createPulls, partRows, setCount } from "./pull.js";

register(app.layerKinds, { cfMul: app.cfMul, nullLocal: app.nullLocal, valueAt: app.valueAt });
Object.assign(app.layerKinds.get("model"), drawing);
Object.assign(app.layerKinds.get("object"), objectDrawing);
app.layerKinds.get("picture").warning = app.layerKinds.get("drawing").warning = warning;
app.registerCommandHooks({ beside: { partRows, importModel, exportResult, saved, newObject, panelRows: (body, store, layer) => pictureRows(body, layer) ?? frameRows(body, layer) ?? panelRows(body, store, layer), importPictures, importSeries: () => void importSeries(), savedFlat, arrange, askProject, stageSettings, layerRow, setTool, sizeBy, toolNow: () => tool().name, celUnder, deleteFrame, drawCels, holdFrame, newDrawing, newFrame, pressCel, flatStrip } });
window.__animator.studio = { recovery, pulls: Object.assign(app.viewport.pulls(createPulls), { setCount }), addModel, flat: { addPictures, stageAt, holdsAt, heldNow, look, ready, tool, setSize, keptNow, forget, gridOf, keptPixels, forgetPixels, addColour, changeColour, removeColour, coloursOf, importSeries } };
