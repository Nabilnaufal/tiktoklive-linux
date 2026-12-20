"use strict";
// Linux port bootstrap: intercept Windows-only native modules before main-bundle loads.
const Module = require("module");
const path = require("path");
const { EventEmitter } = require("events");
const origLoad = Module._load;
const shimDir = path.join(__dirname, "linux-shim");
const shimMap = {
  "@bytegecko/node-client": "gecko.js",
};
let electronShim = null;
function patchElectron(real) {
  if (electronShim) return electronShim;
  try {
    if (real.app) {
      if (typeof real.app.setGeckoCachePath !== "function") real.app.setGeckoCachePath = () => {};
      if (typeof real.app.isStartupWindowShowing !== "function") real.app.isStartupWindowShowing = () => false;
      if (typeof real.app.getStartupWindowShowTime !== "function") real.app.getStartupWindowShowTime = () => 0;
      if (typeof real.app.closeStartupWindow !== "function") real.app.closeStartupWindow = async () => {};
    }
  } catch (err) {}
  const ttnet = Object.assign(new EventEmitter(), {
    urlDispatch: async (r) => (typeof r === "string" ? { finalURL: r, url: r } : r),
    setBypassTTNetURLPatterns: () => true,
    triggerGetDomain: () => true,
    updateStoreRegionConfigFromResponse: () => true,
    startWithParams: () => true,
  });
  const lynx = Object.assign(new EventEmitter(), {
    setCDNMultiVersionParams: async () => true,
    openTTLSProfile: async () => ({ code: 0 }),
    registerWindowMoveListener: () => true,
    enableLog: () => true,
  });
  const perfMonitor = Object.assign(new EventEmitter(), {
    addProc: () => true,
    removeProc: () => true,
    setProcAlias: () => true,
    setSampleInterval: () => true,
    setCpuMonitor: () => true,
    setGpuMonitor: () => true,
    setMemoryMonitor: () => true,
    setFpsMonitor: () => true,
    setHangMonitor: () => true,
    setHardwareMonitor: () => true,
    trackStartup: () => true,
  });
  const atomAutoUpdater = Object.assign(new EventEmitter(), {
    init: () => true,
    initReporterInfo: () => true,
    checkForUpdates: async () => {
      setImmediate(() => atomAutoUpdater.emit("check-update-finished", null, { netSuccess: true, enable: false, version: "1.41.2" }));
      return null;
    },
    checkForUpdatesFromTron: async () => {
      setImmediate(() => atomAutoUpdater.emit("check-update-finished", null, { netSuccess: true, enable: false, version: "1.41.2" }));
      return null;
    },
    download: async () => true,
    cancelDownload: () => true,
    quitAndInstall: () => true,
    silentInstall: async () => true,
  });
  const ttCrashReporter = {
    init: () => true,
    addCrashContext: () => true,
  };
  const parfait = {
    init: async () => ({}),
    reset: async () => true,
    uploadFile: async () => true,
  };
  const extras = {
    NativeConfigManager: { apply: () => true, get: () => ({}) },
    ttnet,
    lynx,
    perfMonitor,
    atomAutoUpdater,
    ttCrashReporter,
    parfait,
  };
  try {
    for (const key of Object.keys(extras)) if (real[key] === undefined) real[key] = extras[key];
  } catch (err) {}
  try {
    if (real.ipcMain && typeof real.ipcMain.handle === "function") {
      const connected = () => ({ code: 0 });
      for (const [channel, fn] of [
        ["PROCESS_DETECTOR_CONNECT", connected],
        ["PROCESS_DETECTOR_DISCONNECT", connected],
        ["PROCESS_DETECTOR_UNREGISTER_ALL", () => true],
      ]) {
        try { real.ipcMain.handle(channel, fn); } catch (err) {}
      }
      try { real.ipcMain.on("PROCESS_DETECTOR_HEARTBEAT", () => {}); } catch (err) {}
    }
  } catch (err) {}
  const missing = Object.keys(extras).filter((key) => {
    try { return real[key] !== extras[key]; } catch (err) { return true; }
  });
  if (!missing.length) {
    electronShim = real;
    return electronShim;
  }
  const out = {};
  for (const key of Object.getOwnPropertyNames(real)) {
    try { Object.defineProperty(out, key, Object.getOwnPropertyDescriptor(real, key)); } catch (err) {}
  }
  for (const key of Object.keys(extras)) if (out[key] === undefined) out[key] = extras[key];
  electronShim = out;
  return electronShim;
}
Module._load = function (request, parent, isMain) {
  if (request === "electron") return patchElectron(origLoad.call(this, request, parent, isMain));
  if (Object.prototype.hasOwnProperty.call(shimMap, request)) {
    return origLoad.call(this, path.join(shimDir, shimMap[request]), parent, isMain);
  }
  if (request === "./sdk/lib/libMediaSDK_Client.node") {
    return origLoad.call(this, path.join(shimDir, "mediasdk.js"), parent, isMain);
  }
  if (request === "./aisdk/AISDK_Client.node") {
    return origLoad.call(this, path.join(shimDir, "aisdk.js"), parent, isMain);
  }
  if (request.endsWith("node_sqlite3.node") || request === "bindings") {
    if (request === "bindings") return (name) => {
      if (name === "node_sqlite3.node") return origLoad.call(this, path.join(shimDir, "sqlite3-binding.js"), parent, isMain);
      return origLoad.apply(this, arguments);
    };
    return origLoad.call(this, path.join(shimDir, "sqlite3-binding.js"), parent, isMain);
  }
  try {
    return origLoad.apply(this, arguments);
  } catch (err) {
    if (process.env.TLS_SHIM_DEBUG) {
      process.stderr.write(`[linux-shim] load failed: ${request} from ${parent && parent.filename}: ${err && err.message}\n`);
    }
    throw err;
  }
};
var d=Object.create;var c=Object.defineProperty;var u=Object.getOwnPropertyDescriptor;var g=Object.getOwnPropertyNames;var C=Object.getPrototypeOf,p=Object.prototype.hasOwnProperty;var h=(a,e,t,s)=>{if(e&&typeof e=="object"||typeof e=="function")for(let n of g(e))!p.call(a,n)&&n!==t&&c(a,n,{get:()=>e[n],enumerable:!(s=u(e,n))||s.enumerable});return a};var m=(a,e,t)=>(t=a!=null?d(C(a)):{},h(e||!a||!a.__esModule?c(t,"default",{value:a,enumerable:!0}):t,a));var l=m(require("module")),r=m(require("path")),o=require("electron"),i={status:"unavailable"};globalThis.__mainCompileCacheDiagnostic=i;var b=()=>{let{enableCompileCache:a}=l.default;if(typeof a=="function")try{let e=r.default.join(o.app.getPath("temp"),"tiktok-live-studio-compile-cache",o.app.getVersion());i.requestedDirectory=e;let t=a(e),s={0:"failed",1:"enabled",2:"already-enabled",3:"disabled"};i.status=s[t.status]??"unknown",i.statusCode=t.status,i.directory=t.directory,i.message=t.message}catch(e){i.status="error",i.message=e instanceof Error?e.message:String(e)}};b();var f=performance.now();require(r.default.join(__dirname,"main-bundle.js"));i.mainBundleLoadMs=Math.round(performance.now()-f);
//# sourceMappingURL=main.js.map
