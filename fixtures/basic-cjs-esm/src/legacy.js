const path = require("path");
const { helper } = require("./helper");

function legacyJoin(a, b) {
  return path.join(a, helper(b));
}

module.exports = legacyJoin;
