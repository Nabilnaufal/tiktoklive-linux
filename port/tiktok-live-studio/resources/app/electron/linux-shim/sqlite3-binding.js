"use strict";
// Linux shim for build/node_sqlite3.node (node-sqlite3 v5 native binding), backed by
// Electron's bundled node:sqlite. Provides the callback-style Database/Statement API
// expected by the bundled sqlite3 JS wrapper and TypeORM.
const { EventEmitter } = require("events");
const { DatabaseSync } = require("node:sqlite");

const SQLITE_OK = 0;
const SQLITE_ERROR = 1;
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

function normValue(v) {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.getTime();
  return v;
}
function normParams(args) {
  let params = args;
  if (params.length === 1 && (params[0] === undefined || params[0] === null)) return [];
  if (params.length === 1 && Array.isArray(params[0])) params = params[0];
  else if (params.length === 1 && params[0] && typeof params[0] === "object" && !(params[0] instanceof Date) && !Buffer.isBuffer(params[0]) && !(params[0] instanceof Uint8Array)) {
    const obj = {};
    for (const [k, v] of Object.entries(params[0])) obj[k] = normValue(v);
    return [obj];
  }
  return params.map(normValue);
}
function sqliteError(err) {
  if (err && err.code === undefined) err.code = err.errcode || SQLITE_ERROR;
  return err;
}

class Statement extends EventEmitter {
  constructor(db, sql) {
    super();
    this.db = db;
    this.sql = sql;
    this._stmt = null;
    this._bound = null;
    this.lastID = 0;
    this.changes = 0;
  }
  _prepare() {
    if (!this._stmt) this._stmt = this.db._raw.prepare(this.sql);
    return this._stmt;
  }
  _exec(method, args, cb) {
    const run = () => {
      let result, err = null;
      try {
        const stmt = this._prepare();
        const params = args.length ? normParams(args) : this._bound ? this._bound : [];
        if (method === "all") result = stmt.all(...params);
        else if (method === "get") result = stmt.get(...params);
        else if (method === "each") result = stmt.all(...params);
        else {
          const info = stmt.run(...params);
          this.lastID = Number(info.lastInsertRowid || 0);
          this.changes = Number(info.changes || 0);
          result = { lastID: this.lastID, changes: this.changes };
        }
      } catch (e) {
        err = sqliteError(e);
      }
      if (method === "each") {
        if (err) return cb && cb.call(this, err);
        let n = 0;
        for (const row of result || []) {
          n++;
          if (this._eachCb) this._eachCb.call(this, null, row);
        }
        if (this._completeCb) this._completeCb.call(this, null, n);
        return;
      }
      if (cb) cb.call(this, err, result);
    };
    process.nextTick(run);
    return this;
  }
  _split(args) {
    args = Array.from(args);
    let cb = null;
    if (typeof args[args.length - 1] === "function") cb = args.pop();
    return [args, cb];
  }
  run() {
    const [args, cb] = this._split(arguments);
    return this._exec("run", args, cb);
  }
  get() {
    const [args, cb] = this._split(arguments);
    return this._exec("get", args, cb);
  }
  all() {
    const [args, cb] = this._split(arguments);
    return this._exec("all", args, cb);
  }
  each() {
    let args = Array.from(arguments);
    let cb = null, complete = null;
    if (typeof args[args.length - 1] === "function") cb = args.pop();
    if (typeof args[args.length - 1] === "function") complete = args.pop();
    this._eachCb = cb;
    this._completeCb = complete;
    return this._exec("each", args, cb);
  }
  bind() {
    const [args, cb] = this._split(arguments);
    this._bound = normParams(args);
    if (cb) process.nextTick(() => cb.call(this, null));
    return this;
  }
  reset(cb) {
    this._bound = null;
    if (cb) process.nextTick(() => cb.call(this, null));
    return this;
  }
  finalize(cb) {
    this._stmt = null;
    if (cb) process.nextTick(() => cb.call(this, null));
    return this;
  }
}

class Database extends EventEmitter {
  constructor(filename, mode, callback) {
    super();
    if (typeof mode === "function") {
      callback = mode;
      mode = undefined;
    }
    this.filename = filename;
    this.memory = filename === ":memory:" || filename === "";
    this.open = false;
    this._stmts = new Map();
    this._raw = null;
    let err = null;
    try {
      const readOnly = typeof mode === "number" && (mode & 1) === 1 && (mode & 2) === 0;
      this._raw = new DatabaseSync(filename || ":memory:", { readOnly: !!readOnly });
      this.open = true;
    } catch (e) {
      err = sqliteError(e);
    }
    process.nextTick(() => {
      if (err) {
        if (callback) callback.call(this, err);
        else if (this.listenerCount("error")) this.emit("error", err);
        return;
      }
      this.emit("open");
      if (callback) callback.call(this, null);
    });
  }
  _stmt(sql) {
    let stmt = this._stmts.get(sql);
    if (!stmt) {
      stmt = new Statement(this, sql);
      this._stmts.set(sql, stmt);
    }
    return stmt;
  }
  _split(args) {
    args = Array.from(args);
    let cb = null;
    if (typeof args[args.length - 1] === "function") cb = args.pop();
    return [args, cb];
  }
  run(sql) {
    const [rest, cb] = this._split(Array.prototype.slice.call(arguments, 1));
    const stmt = this._execDirect(sql, "run", normParams(rest), cb);
    return this;
  }
  get(sql) {
    const [rest, cb] = this._split(Array.prototype.slice.call(arguments, 1));
    this._execDirect(sql, "get", normParams(rest), cb);
    return this;
  }
  all(sql) {
    const [rest, cb] = this._split(Array.prototype.slice.call(arguments, 1));
    this._execDirect(sql, "all", normParams(rest), cb);
    return this;
  }
  each(sql) {
    let rest = Array.prototype.slice.call(arguments, 1);
    let cb = null, complete = null;
    if (typeof rest[rest.length - 1] === "function") cb = rest.pop();
    if (typeof rest[rest.length - 1] === "function") complete = rest.pop();
    this._execDirect(sql, "each", normParams(rest), cb, complete);
    return this;
  }
  _execDirect(sql, method, params, cb, complete) {
    process.nextTick(() => {
      let result, err = null, lastID = 0, changes = 0;
      try {
        if (!this._raw) throw new Error("SQLITE_MISUSE: Database is closed");
        const stmt = this._raw.prepare(sql);
        if (method === "all" || method === "each") result = stmt.all(...params);
        else if (method === "get") result = stmt.get(...params);
        else {
          const info = stmt.run(...params);
          lastID = Number(info.lastInsertRowid || 0);
          changes = Number(info.changes || 0);
          this.lastID = lastID;
          this.changes = changes;
        }
      } catch (e) {
        err = sqliteError(e);
      }
      if (method === "each") {
        if (err) return cb && cb.call(this, err);
        let n = 0;
        for (const row of result || []) {
          n++;
          if (cb) cb.call(this, null, row);
        }
        if (complete) complete.call(this, null, n);
        return;
      }
      if (cb) {
        if (err) cb.call(this, err);
        else if (method === "run") cb.call({ lastID, changes }, null);
        else cb.call(this, null, result);
      }
    });
  }
  exec(sql, cb) {
    process.nextTick(() => {
      let err = null;
      try {
        if (!this._raw) throw new Error("SQLITE_MISUSE: Database is closed");
        this._raw.exec(sql);
      } catch (e) {
        err = sqliteError(e);
      }
      if (cb) cb.call(this, err);
    });
    return this;
  }
  prepare(sql, cb) {
    const stmt = this._stmt(sql);
    if (cb) process.nextTick(() => cb.call(this, null, stmt));
    return stmt;
  }
  serialize(cb) {
    if (cb) cb.call(this);
    return this;
  }
  parallelize(cb) {
    if (cb) cb.call(this);
    return this;
  }
  configure(option, cb) {
    if (cb) process.nextTick(() => cb.call(this, null));
    return this;
  }
  loadExtension(path, cb) {
    if (cb) process.nextTick(() => cb.call(this, new Error("SQLITE_ERROR: loadExtension is not supported by Linux shim")));
    return this;
  }
  close(cb) {
    process.nextTick(() => {
      let err = null;
      try {
        if (this._raw) {
          this._raw.close();
          this._raw = null;
          this.open = false;
        }
      } catch (e) {
        err = sqliteError(e);
      }
      if (cb) cb.call(this, err);
      else if (err && this.listenerCount("error")) this.emit("error", err);
    });
    return this;
  }
}

class Backup extends EventEmitter {
  constructor() {
    super();
    throw new Error("SQLite backup is not supported by Linux shim");
  }
}

module.exports = {
  Database,
  Statement,
  Backup,
  SQLITE_OK,
  SQLITE_ERROR,
  SQLITE_BUSY,
  SQLITE_LOCKED,
  BUSY: SQLITE_BUSY,
  LOCKED: SQLITE_LOCKED,
  ERROR: SQLITE_ERROR,
  OK: SQLITE_OK,
  OPEN_READONLY: 1,
  OPEN_READWRITE: 2,
  OPEN_CREATE: 4,
  OPEN_FULLMUTEX: 0x10000,
  OPEN_URI: 0x40,
  OPEN_SHAREDCACHE: 0x20000,
  OPEN_PRIVATECACHE: 0x40000,
};
