'use strict';

const pkg = require('./package.json');
const { computerPayloadResources } = require('./electron/scripts/computer-package.cjs');

module.exports = {
  ...pkg.build,
  extraResources: [...(pkg.build.extraResources || []), ...computerPayloadResources()],
};
