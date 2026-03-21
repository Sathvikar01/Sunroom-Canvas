const crypto = require("node:crypto");
const path = require("node:path");

function nowIso() {
  return new Date().toISOString();
}

function generateId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  while (code.length < 6) {
    const index = crypto.randomInt(0, chars.length);
    code += chars[index];
  }
  return code;
}

function randomBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeJsonParse(value, fallback) {
  try {
    return JSON.parse(value);
  } catch (error) {
    return fallback;
  }
}

function normalizePeerUrls(peerUrls) {
  return peerUrls
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => value.replace(/\/+$/, ""));
}

function ensureAbsoluteDir(value, cwd) {
  return path.isAbsolute(value) ? value : path.join(cwd, value);
}

module.exports = {
  delay,
  ensureAbsoluteDir,
  generateId,
  generateRoomCode,
  normalizePeerUrls,
  nowIso,
  randomBetween,
  safeJsonParse,
};
