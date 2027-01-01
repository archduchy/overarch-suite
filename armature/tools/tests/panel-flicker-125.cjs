// panel-flicker.cjs in a program that really runs at 125 %, as on a screen set to it: there a canvas may cover one pixel more or fewer than its size says.
module.exports = (h) => require("./panel-flicker.cjs")(h, 1.25);
module.exports.before = () => require("electron").app.commandLine.appendSwitch("force-device-scale-factor", "1.25");
