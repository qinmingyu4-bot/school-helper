"use strict";

const fs = require("node:fs");
const vm = require("node:vm");

// Isolated function tests provide their own DOM, navigation and API doubles.
// Each named dependency uses the same live doubles as the original VM context.
function wire(context, ...names) {
  context.runtime = context;
  context.features ||= {};
  for (const name of names) context.features[name] = context;
  return context;
}

function actions(context, file) {
  const registry = {};
  context.window ||= {};
  context.window.StudyBridgeModules = registry;
  vm.runInContext(fs.readFileSync(require.resolve("../../public/" + file), "utf8"), context);
  const handlers = new Map();
  const register = context.onAction || ((names, fn) => {
    for (const name of [].concat(names)) handlers.set(name, fn);
  });
  Object.values(registry)[0]({ ...context, onAction: register });
  return (button, name = button.dataset.action) => handlers.get(name)(button, name);
}

module.exports = { wire, actions };
