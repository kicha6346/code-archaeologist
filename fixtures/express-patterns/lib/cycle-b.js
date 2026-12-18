const a = require("./cycle-a");

exports.pong = function pong() {
  return a.ping();
};
