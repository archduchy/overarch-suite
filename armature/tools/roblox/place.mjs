// Makes a throwaway place for a proof in Roblox Studio: node tools/roblox/place.mjs <folder with x.rbxmx and x.json> <place.rbxlx>
// The exported files go into ServerStorage.Proof letter for letter (a place is the same kind of XML); x.json says where the parts have to be: { at: [[time, parts…]] }.
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const [, , from, to] = process.argv, names = fs.readdirSync(from).filter((n) => n.endsWith(".rbxmx")).sort(); let n = 0;
const item = (cls, name, inner = "", props = "") => `<Item class="${cls}" referent="PLACE${n++}"><Properties><string name="Name">${name}</string>${props}</Properties>${inner}</Item>\n`;
const inside = (file, i) => fs.readFileSync(path.join(from, file), "utf8").replace(/^<roblox version="4">\n/, "").replace(/<\/roblox>\n$/, "").replaceAll('referent="RBX', `referent="F${i}_`);
const script = (name, text) => item("ModuleScript", name, "", `<ProtectedString name="Source"><![CDATA[${text}]]></ProtectedString>`), check = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "check.luau"), "utf8");
const proof = names.map((file, i) => item("Folder", path.basename(file, ".rbxmx"), inside(file, i) + script("Expected", `return [==[${fs.readFileSync(path.join(from, file.replace(".rbxmx", ".json")), "utf8")}]==]`))).join("");
fs.writeFileSync(to, `<roblox version="4">\n${item("Workspace", "Workspace")}${item("ServerStorage", "ServerStorage", item("Folder", "Proof", proof) + script("Check", check))}</roblox>\n`);
console.log(names.length, "animations in", to);
