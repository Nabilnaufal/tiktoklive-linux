"use strict";
// Linux shim for aisdk/AISDK_Client.node (AI/VLM engine, not used for basic streaming).
const pending = [];
let callback = null;

function varint(n) {
  const out = [];
  n = Number(n) >>> 0;
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n & 0x7f);
  return Buffer.from(out);
}
function tag(field, wire) { return varint((field << 3) | wire); }
function str(field, value) {
  const b = Buffer.from(String(value), "utf8");
  return Buffer.concat([tag(field, 2), varint(b.length), b]);
}
function uint(field, value) { return Buffer.concat([tag(field, 0), varint(value)]); }
function bool(field, value) { return Buffer.concat([tag(field, 0), Buffer.from([value ? 1 : 0])]); }
function sub(field, buf) { return Buffer.concat([tag(field, 2), varint(buf.length), buf]); }
function readVarint(buf, pos) {
  let result = 0, shift = 0, b;
  do { b = buf[pos++]; result |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
  return [result >>> 0, pos];
}
function parseRequest(header) {
  const out = {};
  if (!Buffer.isBuffer(header)) return out;
  let pos = 0;
  while (pos < header.length) {
    let key;
    [key, pos] = readVarint(header, pos);
    const field = key >>> 3, wire = key & 7;
    if (wire === 0) { let v; [v, pos] = readVarint(header, pos); }
    else if (wire === 2) {
      let len; [len, pos] = readVarint(header, pos);
      const data = header.subarray(pos, pos + len);
      pos += len;
      if (field === 2) out.callid = data.toString("utf8");
      else if (field === 4) out.name = data.toString("utf8");
    } else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else break;
  }
  return out;
}
function emitResponse(name, callid, payload) {
  const response = Buffer.concat([bool(1, true), str(3, name), str(4, callid), str(5, name)]);
  const event = Buffer.concat([str(1, name), uint(2, Date.now()), sub(3, response)]);
  const data = { eventHeader: event, serializedData: payload || Buffer.alloc(0) };
  if (callback) callback(3001, callid, true, data);
  else pending.push(data);
}
function handle(req) {
  const parsed = parseRequest(req && req.requestHeader);
  const name = parsed.name || "unknown";
  const callid = parsed.callid || "";
  if (process.env.TLS_SHIM_DEBUG) process.stderr.write(`[linux-shim] aisdk ${name} callid=${callid}\n`);
  // Empty ai_config.Initialize.Response decodes to defaults (errorCode 0).
  setImmediate(() => emitResponse(name, callid, Buffer.alloc(0)));
}
module.exports = {
  AI_API_SetCallback(fn) {
    callback = fn;
    while (pending.length && callback) callback(3001, "", true, pending.shift());
    return true;
  },
  AI_API_Initialize(req) { handle(req); return true; },
  pbCall(req) { handle(req); return true; },
  AI_API_ResetParfait() { return 0; },
  AI_API_PreUninitialize() { return true; },
  AI_API_Uninitialize() { return true; },
  AI_API_IsServerAlive() { return false; },
  AI_API_GetServerProcessState() { return "exited"; },
  AI_API_KillServer() { return true; },
};
