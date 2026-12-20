"use strict";
// Linux shim for @bytegecko/node-client. Gecko only downloads Lynx plugin bundles;
// no-op loaders let the app start without the Windows native addon.
const fs = require("fs");
const os = require("os");
const path = require("path");

const GeckoEnv = { Test: 1, Online: 2, 1: "Test", 2: "Online" };
const GeckoLogLevel = { Debug: 0, Info: 1, Warnning: 2, Error: 3 };
const GeckoDownloadPriority = { Low: 0, Medium: 1, High: 2, UseInteraction: 3 };
const GeckoCleanType = { updateSuccess: 1, deleteBeforeUpdate: 2, universalStrategies: 3, oldVersions: 4 };

class GeckoVersionLoader {
  init(accessKey, channel) {
    this.channel = channel;
    return true;
  }
  getVersion() {
    return "0.0.0";
  }
  getPath(sub) {
    const dir = path.join(os.tmpdir(), "tiktok-live-studio-gecko-stub", String(this.channel || "default"));
    fs.mkdirSync(dir, { recursive: true });
    return sub && sub !== "." ? path.join(dir, sub) : dir;
  }
  release() {}
}

const GeckoClient = {
  init() {},
  setEnableProxy() {},
  destroy() {},
  getVersionLoader(accessKey, channel) {
    const loader = new GeckoVersionLoader();
    return loader.init(accessKey, channel) ? loader : null;
  },
  updateResource(options) {
    if (!options || typeof options.callbackResult !== "function") return;
    setImmediate(() => {
      const channelsResult = {};
      for (const channel of options.channels || []) {
        channelsResult[channel] = { isSuccess: true, version: "0.0.0" };
      }
      try {
        options.callbackResult({ isSuccess: true, accessKey: options.accessKey, channelsResult });
      } catch (err) {
        console.error("[linux-shim] gecko callbackResult error:", err);
      }
    });
  },
};

exports.GeckoEnv = GeckoEnv;
exports.GeckoLogLevel = GeckoLogLevel;
exports.GeckoDownloadPriority = GeckoDownloadPriority;
exports.GeckoCleanType = GeckoCleanType;
exports.GeckoClient = GeckoClient;
exports.getNativeBinding = () => ({ GeckoClient, GeckoVersionLoader });
