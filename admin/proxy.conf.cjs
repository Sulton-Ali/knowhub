'use strict';

/* eslint-disable @typescript-eslint/no-require-imports */

const { bypassAuthUiProxy } = require('../web/dev-proxy/bypass-auth-ui-proxy.cjs');

const apiTarget = {
  target: 'http://localhost:3000',
  secure: false,
  changeOrigin: true,
};

/** @type {Record<string, import('vite').ProxyOptions>} */
module.exports = {
  '/auth': {
    ...apiTarget,
    bypass(req) {
      return bypassAuthUiProxy(req);
    },
  },
  '/v1': apiTarget,
};
