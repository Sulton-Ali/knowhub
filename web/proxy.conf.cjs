'use strict';

/* eslint-disable @typescript-eslint/no-require-imports */

const { bypassAuthUiProxy } = require('./dev-proxy/bypass-auth-ui-proxy.cjs');
const { AUTH_PROXY_CONTEXT } = require('./dev-proxy/auth-proxy-context.cjs');

const apiTarget = {
  target: 'http://localhost:3000',
  secure: false,
  changeOrigin: true,
};

/** @type {Record<string, import('vite').ProxyOptions>} */
module.exports = {
  [AUTH_PROXY_CONTEXT]: {
    ...apiTarget,
    bypass(req) {
      return bypassAuthUiProxy(req);
    },
  },
  '/v1': apiTarget,
};
