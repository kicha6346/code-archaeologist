const mw = require("./middleware");

function createApp(req) {
  // Resolved static namespace call -> lib/middleware/index.js#init
  mw.init();
  // Unresolved dynamic/untyped parameter call -> must NOT produce a guessed call edge
  req.use();
}

module.exports = createApp;
