const b = require("./cycle-b");

exports.ping = function ping() {
  return b.pong();
};
