"use strict";
// Linux shim for MediaSDK_Client.node. Hosts the official Windows addon in Wine
// (see mediasdk-host.js) and bridges the same sync API + async callback contract.
const { spawn } = require("child_process");
const fs = require("fs");
const net = require("net");
const path = require("path");

const runtimeDir = process.env.TLS_RUNTIME_DIR || path.resolve(__dirname, "../../../../../../runtime");
const electronDir = path.resolve(__dirname, "..");
const addonPath = path.join(electronDir, "sdk/lib/MediaSDK_Client.node");
const helperPath = path.join(__dirname, "mediasdk-host.js");
const wineBin = process.env.TLS_WINE_BIN || path.join(runtimeDir, "wine/wine-12.0-rc2-amd64-wow64/bin/wine");
const nodeExe = process.env.TLS_WIN_NODE || path.join(runtimeDir, "node-win/node-v22.22.0-win-x64/node.exe");
const prefix = process.env.TLS_WINEPREFIX || path.join(runtimeDir, "wineprefix");
const logPath = path.join(runtimeDir, "mediasdk-host.log");
const nativeLogPath = path.join(runtimeDir, "mediasdk-native.log");

function toWin(p) {
  return "Z:" + path.resolve(p).replace(/\//g, "\\");
}
function log(msg) {
  try { fs.appendFileSync(logPath, `[linux-shim ${new Date().toISOString()}] ${msg}\n`); } catch (err) {}
}

function encode(v) {
  if (v == null) return v;
  if (Buffer.isBuffer(v)) return { __b64: v.toString("base64") };
  if (ArrayBuffer.isView(v)) return { __b64: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") };
  if (Array.isArray(v)) return v.map(encode);
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) out[k] = encode(v[k]);
    return out;
  }
  return v;
}
function decode(v) {
  if (v == null) return v;
  if (Array.isArray(v)) return v.map(decode);
  if (typeof v === "object") {
    if (typeof v.__b64 === "string") return Buffer.from(v.__b64, "base64");
    if (typeof v.__bigint === "string") return BigInt(v.__bigint);
    if (typeof v.__num === "string") return Number(v.__num);
    const out = {};
    for (const k of Object.keys(v)) out[k] = decode(v[k]);
    return out;
  }
  return v;
}

function summarize(v) {
  if (typeof v === "string") return v.length > 180 ? `${v.slice(0, 180)}…(${v.length})` : v;
  if (Array.isArray(v)) return `[${v.map(summarize).join(", ")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).join(",")}}`;
  return String(v);
}

let callback = null;
let nativeBridgeCallback = null;
const pendingCallbacks = [];
let serverAlive = false;
let serverState = 2;
let nativeBridgeConnected = false;
let helper = null;
let sock = null;
let helperFailed = false;
const outQueue = [];
let nextId = 1;

function dispatchCallback(args) {
  if (callback) {
    try { callback.apply(null, args); } catch (err) { log(`callback threw: ${err && err.stack || err}`); }
  } else {
    pendingCallbacks.push(args);
  }
}
function setState(alive, state) {
  serverAlive = !!alive;
  if (typeof state === "number") serverState = state;
}

const server = net.createServer((conn) => {
  if (sock) { try { conn.destroy(); } catch (err) {} return; }
  sock = conn;
  sock.setEncoding("utf8");
  sock.setNoDelay(true);
  let buf = "";
  sock.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line || line[0] !== "{") continue;
      let msg;
      try { msg = JSON.parse(line); } catch (err) { continue; }
      if (msg.type === "cb") dispatchCallback(decode(msg.args || []));
      else if (msg.type === "state") setState(msg.alive, msg.state);
      else if (msg.type === "nativeCb") {
        const args = decode(msg.args || []);
        log(`native callback args=${summarize(args)}`);
        if (nativeBridgeCallback) {
          try { nativeBridgeCallback(args[0]); } catch (err) { log(`native callback threw: ${err && err.stack || err}`); }
        }
      }
      else if (msg.type === "bridgeState") {
        nativeBridgeConnected = !!msg.connected;
        log(`bridge state connected=${nativeBridgeConnected}`);
      }
      else if (msg.id != null) log(`helper response id=${msg.id} ok=${!!msg.ok}${msg.error ? ` error=${msg.error}` : ""}`);
      else if (msg.type === "fatal") log(`helper fatal: ${msg.error}`);
    }
  });
  sock.on("error", (err) => log(`socket error: ${err && err.stack || err}`));
  sock.on("close", () => {
    log("helper socket closed");
    if (sock === conn) sock = null;
    setState(false, 2);
  });
  while (outQueue.length && sock && sock.writable) sock.write(outQueue.shift());
});
server.on("error", (err) => log(`server error: ${err && err.stack || err}`));
server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  let env = Object.assign({}, process.env, {
    WINEPREFIX: prefix,
    WINEDEBUG: process.env.WINEDEBUG || "-all",
    WINEDLLOVERRIDES: process.env.WINEDLLOVERRIDES || "mscoree,mshtml=",
    WINEPATH: [
      toWin(path.join(runtimeDir, "mediasdk-win")),
      toWin(path.join(electronDir, "sdk/lib")),
    ].join(";"),
    TLS_HOST_LOG_PATH: toWin(logPath),
    TLS_HOST_PORT: String(port),
  });
  let outFd = -1;
  try { outFd = fs.openSync(nativeLogPath, "a"); } catch (err) {}
  log(`spawning wine helper on 127.0.0.1:${port}`);
  try {
    helper = spawn(wineBin, [nodeExe, toWin(helperPath), toWin(addonPath)], {
      env,
      stdio: ["ignore", outFd >= 0 ? outFd : "ignore", outFd >= 0 ? outFd : "ignore"],
    });
  } catch (err) {
    helperFailed = true;
    log(`spawn failed: ${err && err.stack || err}`);
  }
  if (outFd >= 0) { try { fs.closeSync(outFd); } catch (err) {} }
  if (helper) {
    helper.on("error", (err) => { helperFailed = true; log(`helper error: ${err && err.stack || err}`); });
    helper.on("exit", (code, signal) => {
      log(`helper exited code=${code} signal=${signal}`);
      setState(false, 2);
      helper = null;
      if (code && code !== 0 && !sock) helperFailed = true;
    });
  }
});

function send(method, args) {
  if (helperFailed) {
    log(`cannot send ${method}: helper unavailable`);
    return false;
  }
  if (method === "NativeBridgeConnect" || method === "NativeBridgeDisconnect" || method === "NativeBridgeSendMessage") {
    log(`${method} args=${summarize(args)}`);
  }
  const line = JSON.stringify({ id: nextId++, method, args: encode(args || []) }) + "\n";
  if (sock && sock.writable) {
    try { sock.write(line); } catch (err) { log(`send ${method} failed: ${err && err.stack || err}`); return false; }
  } else {
    outQueue.push(line);
  }
  return true;
}

process.on("exit", () => {
  try { if (sock) sock.end(); } catch (err) {}
  try { if (helper) helper.kill(); } catch (err) {}
  try { server.close(); } catch (err) {}
});

const api = {
  MS_API_SetCallback(fn) {
    callback = fn;
    while (pendingCallbacks.length && callback) {
      const args = pendingCallbacks.shift();
      try { callback.apply(null, args); } catch (err) { log(`queued callback threw: ${err && err.stack || err}`); }
    }
    return true;
  },
  MS_API_Initialize(req) {
    return send("init", [req]);
  },
  pbCall(req, callId) {
    return send("pbCall", [req, callId]);
  },
  MS_API_PreUninitialize() {
    return send("MS_API_PreUninitialize", Array.from(arguments));
  },
  MS_API_Uninitialize() {
    return send("MS_API_Uninitialize", Array.from(arguments));
  },
  MS_API_ResetParfait() {
    send("MS_API_ResetParfait", Array.from(arguments));
    return 0;
  },
  MS_API_IsServerAlive() {
    return serverAlive;
  },
  MS_API_GetServerProcessState() {
    return serverState;
  },
  MS_API_KillServer() {
    setState(false, 2);
    return send("MS_API_KillServer", Array.from(arguments));
  },
  MS_API_AddProc() {
    return 0;
  },
  MS_API_RemoveProc() {
    return true;
  },
  MS_API_SetSampleInterval() {
    return true;
  },
  MS_API_GetChildProcesses() {
    return "[]";
  },
  NativeBridgeConnect() {
    return send("NativeBridgeConnect", Array.from(arguments));
  },
  NativeBridgeIsConnected() {
    return nativeBridgeConnected;
  },
  NativeBridgeDisconnect() {
    nativeBridgeConnected = false;
    return send("NativeBridgeDisconnect", Array.from(arguments));
  },
  NativeBridgeSendMessage() {
    return send("NativeBridgeSendMessage", Array.from(arguments));
  },
  NativeBridgeSetRecvMessageHandler(fn) {
    nativeBridgeCallback = typeof fn === "function" ? fn : null;
    return true;
  },
  DuplicateHandleFromOtherProcess() {
    return 0;
  },
  CloseHandle() {
    return true;
  },
};

module.exports = api;
