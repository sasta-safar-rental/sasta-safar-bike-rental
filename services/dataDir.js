const path = require('path');

// Base directory for all JSON-file stores, generated PDFs, signatures, and
// uploaded documents. Defaults to ./data for local development; in
// production (e.g. Railway), set DATA_DIR to a mounted volume path so
// rental records and files survive redeploys - the container filesystem
// itself is wiped on every deploy.
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');

module.exports = DATA_DIR;
