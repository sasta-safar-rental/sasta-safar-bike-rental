const express = require('express');

// express.Router() whose route handlers may be async: a rejected promise
// (e.g. a database error) is passed to next(err) and handled by the error
// middleware in server.js, instead of leaving the request hanging (Express 4
// does not do this on its own).
function asyncRouter() {
  const router = express.Router();
  ['get', 'post', 'put', 'patch', 'delete'].forEach((method) => {
    const original = router[method].bind(router);
    router[method] = (routePath, ...handlers) => original(
      routePath,
      ...handlers.map((h) => (req, res, next) => Promise.resolve(h(req, res, next)).catch(next)),
    );
  });
  return router;
}

module.exports = asyncRouter;
