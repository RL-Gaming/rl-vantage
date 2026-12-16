// electron-builder hook (package.json build.onNodeModuleFile). The builder leaves every package's "examples" folder
// out of the app, but the 3D map needs one file from three's: examples/jsm/controls/OrbitControls.js. Returning true
// lets the builder into that folder; build.files then keeps only that file from it.
const path = require('node:path');

const KEEP = path.join('three', 'examples');

module.exports = (filePath) => filePath.includes(KEEP);
