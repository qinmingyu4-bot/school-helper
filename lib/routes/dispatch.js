"use strict";

// A route that ends the response may return undefined, including a redirect
// or an open event stream. Only an explicit miss can reach another route.
const NEXT = Symbol("unmatched route");

function dispatch(routes) {
  return async (req, res, url, method) => {
    for (const route of routes) {
      const result = await route(req, res, url, method);
      if (result !== NEXT) return result;
    }
    return NEXT;
  };
}

module.exports = { NEXT, dispatch };
