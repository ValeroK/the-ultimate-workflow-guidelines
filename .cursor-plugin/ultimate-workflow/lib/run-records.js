'use strict';

// The one reader and writer of the run's records (the JSON files under .ultimate-workflow/run/). A file that is missing
// reads as the fallback; a file that is there and cannot be read stops with a message that names it, and never reads as
// empty, so nothing writes over it. A write goes to a temporary file first and is renamed into place: a record is whole
// or as it was.

const fs = require('node:fs');
const path = require('node:path');

/** The file as the user finds it: from `.ultimate-workflow` on, when it is in one. */
function shown(file) {
  const parts = path.resolve(file).split(path.sep);
  const at = parts.lastIndexOf('.ultimate-workflow');
  return at === -1 ? file : parts.slice(at).join('/');
}

const damaged = (file, why) => Object.assign(new Error(`${shown(file)} is damaged (${why})`), { code: 'EDAMAGED', file });

/** The record, or `fallback` when the file is missing. A damaged file throws (`code` EDAMAGED). */
function read(file, fallback = null) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw damaged(file, err.code || err.message);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw damaged(file, err.message);
  }
}

/** A record that is a list: [] when the file is missing; a file that holds no list is damaged. */
function readList(file) {
  const list = read(file, []);
  if (!Array.isArray(list)) throw damaged(file, 'it holds no list');
  return list;
}

/** Write a record whole: its folder made first, a temporary file renamed into place. `pretty`: the indent of JSON.stringify. */
function write(file, value, pretty) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, pretty)}\n`);
    fs.renameSync(temp, file);
  } catch (err) {
    fs.rmSync(temp, { force: true });
    throw err;
  }
}

module.exports = { read, readList, write, shown };
