'use strict';

const { writeJsonAtomic, readJson } = require('./util');

/** Newest-first list of past captures and translations, persisted as JSON. */
class History {
  constructor(file, limit = 200) {
    this.file = file;
    this.limit = limit;
    this.items = [];
  }

  load() {
    const raw = readJson(this.file, []);
    this.items = Array.isArray(raw) ? raw.filter((e) => e && typeof e === 'object' && e.id).slice(0, this.limit) : [];
    return this.items;
  }

  list() {
    return this.items;
  }

  get(id) {
    return this.items.find((e) => e.id === id) || null;
  }

  add(entry) {
    this.items.unshift(entry);
    if (this.items.length > this.limit) this.items.length = this.limit;
    this.save();
    return entry;
  }

  update(id, patch) {
    const entry = this.get(id);
    if (!entry) return null;
    Object.assign(entry, patch);
    this.save();
    return entry;
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter((e) => e.id !== id);
    if (this.items.length !== before) this.save();
    return this.items.length !== before;
  }

  clear() {
    this.items = [];
    this.save();
  }

  save() {
    writeJsonAtomic(this.file, this.items);
  }
}

module.exports = { History };
