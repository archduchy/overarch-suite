// key-shapes.cjs in a program that really runs at 175 %, as on a screen set to it: every pixel of a key as it reaches the screen.
module.exports = (h) => require("./key-shapes.cjs")(h, 1.75);
module.exports.before = () => require("electron").app.commandLine.appendSwitch("force-device-scale-factor", "1.75");
