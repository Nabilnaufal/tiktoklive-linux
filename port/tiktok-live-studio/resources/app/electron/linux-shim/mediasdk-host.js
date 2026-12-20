"use strict";
// Runs under Windows Node inside Wine; hosts the official Windows N-API MediaSDK_Client.node
// and bridges its sync calls + async callbacks to the Linux Electron main process over a local TCP socket.
const fs = require("fs");
const net = require("net");

const addonPath = process.argv[2];
const port = Number(process.env.TLS_HOST_PORT);
const logPath = process.env.TLS_HOST_LOG_PATH || "";
function log(msg) {
  if (!logPath) return;
  try { fs.appendFileSync(logPath, `[host ${new Date().toISOString()}] ${msg}\n`); } catch (e) {}
}

let sock = null;
const outQueue = [];
function send(obj) {
  const line = JSON.stringify(obj) + "\n";
  if (sock && sock.writable) sock.write(line);
  else outQueue.push(line);
}

function encode(v, depth) {
  depth = depth || 0;
  if (depth > 8) return null;
  if (v == null) return v;
  if (Buffer.isBuffer(v)) return { __b64: v.toString("base64") };
  if (ArrayBuffer.isView(v)) return { __b64: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") };
  if (v instanceof ArrayBuffer) return { __b64: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map((x) => encode(x, depth + 1));
  if (typeof v === "bigint") return { __bigint: v.toString() };
  if (typeof v === "number" && !Number.isFinite(v)) return { __num: String(v) };
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) out[k] = encode(v[k], depth + 1);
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
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      if (parsed && typeof parsed === "object") {
        return `json{contentType=${parsed.contentType || ""},displayId=${parsed.displayId || ""},textureId=${parsed.textureId || parsed.content && parsed.content.textureId || ""}}`;
      }
    } catch (err) {}
    return v.length > 180 ? `${v.slice(0, 180)}…(${v.length})` : v;
  }
  if (Array.isArray(v)) return `[${v.map(summarize).join(", ")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).join(",")}}`;
  return String(v);
}

let addon;
try {
  addon = require(addonPath);
  log(`loaded addon ${addonPath}`);
} catch (err) {
  log(`load failed: ${err && err.stack || err}`);
  try { fs.writeFileSync(logPath + ".fatal", String(err && err.stack || err)); } catch (e) {}
  process.exit(1);
}

addon.MS_API_SetCallback(function () {
  try {
    send({ type: "cb", args: encode(Array.prototype.slice.call(arguments)) });
  } catch (err) {
    log(`callback encode failed: ${err && err.stack || err}`);
  }
});

// SharedTexture_STService uses the addon's native bridge independently of the
// MediaSDK callback. Forward its messages over the same localhost transport.
if (typeof addon.NativeBridgeSetRecvMessageHandler === "function") {
  try {
    addon.NativeBridgeSetRecvMessageHandler(function (message) {
      log(`native callback message=${summarize(message)}`);
      send({ type: "nativeCb", args: [encode(message)] });
    });
  } catch (err) {
    log(`NativeBridgeSetRecvMessageHandler failed: ${err && err.stack || err}`);
  }
}

let lastAlive = null;
let lastState = null;
let lastBridgeConnected = null;
function pollState() {
  try {
    const alive = !!addon.MS_API_IsServerAlive();
    const state = addon.MS_API_GetServerProcessState();
    if (alive !== lastAlive || state !== lastState) {
      lastAlive = alive;
      lastState = state;
      send({ type: "state", alive, state });
    }
  } catch (err) {}
  try {
    const connected = typeof addon.NativeBridgeIsConnected === "function" && !!addon.NativeBridgeIsConnected();
    if (connected !== lastBridgeConnected) {
      lastBridgeConnected = connected;
      send({ type: "bridgeState", connected });
    }
  } catch (err) {}
}
pollState();
setInterval(pollState, 100);

sock = net.connect(port, "127.0.0.1", () => {
  log(`connected to 127.0.0.1:${port}`);
  while (outQueue.length && sock.writable) sock.write(outQueue.shift());
});
sock.setEncoding("utf8");
sock.setNoDelay(true);
let buffered = "";
sock.on("data", (chunk) => {
  buffered += chunk;
  let nl;
  while ((nl = buffered.indexOf("\n")) >= 0) {
    const line = buffered.slice(0, nl);
    buffered = buffered.slice(nl + 1);
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (err) { log(`bad input: ${err}`); continue; }
    handle(msg);
  }
});
sock.on("error", (err) => log(`socket error: ${err && err.stack || err}`));
sock.on("close", () => {
  try { if (typeof addon.MS_API_KillServer === "function") addon.MS_API_KillServer(); } catch (err) {}
  process.exit(0);
});

function handle(msg) {
  const id = msg.id;
  const method = msg.method;
  try {
    const args = decode(msg.args || []);
    if (method === "NativeBridgeConnect" || method === "NativeBridgeDisconnect" || method === "NativeBridgeSendMessage") {
      log(`${method} args=${summarize(args)}`);
    }
    if (method === "init") {
      const result = addon.MS_API_Initialize(args[0]);
      send({ id, ok: true, result: encode(result) });
    } else if (method === "pbCall") {
      const result = addon.pbCall(args[0], args[1]);
      send({ id, ok: true, result: encode(result) });
    } else if (typeof addon[method] === "function") {
      const result = addon[method].apply(addon, args);
      if (method === "NativeBridgeConnect" || method === "NativeBridgeDisconnect" || method === "NativeBridgeSendMessage") {
        log(`${method} result=${summarize(result)}`);
      }
      send({ id, ok: true, result: encode(result) });
    } else {
      send({ id, ok: false, error: `unknown method ${method}` });
    }
  } catch (err) {
    log(`${method} failed: ${err && err.stack || err}`);
    send({ id, ok: false, error: String(err && err.message || err) });
  }
}
