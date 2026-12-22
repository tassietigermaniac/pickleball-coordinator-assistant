// Express 4 does not forward rejected route promises to error middleware.
function asyncRoute(handler) {
  return (req, res, next) => handler(req, res).catch(next);
}

module.exports = asyncRoute;
