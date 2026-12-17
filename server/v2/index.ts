import { Router, type Request, type Response, type NextFunction } from "express";
import { MongoClient, ObjectId } from "mongodb";
import { S3Client, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";

const router = Router();
const mongoUri = process.env.MONGODB_URI || "";
const dbName = process.env.MONGODB_DB_NAME || "dubber_studios";
const jwtSecret = process.env.JWT_SECRET || "";
const bucket = process.env.R2_BUCKET_NAME || "";
const r2Configured = Boolean(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && bucket);
const s3 = r2Configured ? new S3Client({
  region: "auto",
  endpoint: process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! },
}) : null;

let mongoClient: MongoClient | null = null;
let dbPromise: Promise<ReturnType<MongoClient["db"]>> | null = null;
async function getDb() {
  if (!mongoUri) throw new Error("MongoDB is not configured. Set MONGODB_URI.");
  if (!dbPromise) {
    mongoClient = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 8000 });
    dbPromise = mongoClient.connect().then((client) => client.db(dbName));
  }
  return dbPromise;
}
function requireConfig(res: Response) {
  if (!jwtSecret) { res.status(503).json({ error: "Authentication is not configured. Set JWT_SECRET." }); return false; }
  return true;
}
function auth(req: Request, res: Response, next: NextFunction) {
  if (!requireConfig(res)) return;
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ error: "Bearer token required." });
  try {
    const payload = jwt.verify(token, jwtSecret) as { sub: string; username: string };
    (req as any).user = payload;
    next();
  } catch { return res.status(401).json({ error: "Invalid or expired token." }); }
}
const asyncRoute = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req, res)).catch(next);

router.get("/status", (_req, res) => res.json({
  app: "DUBBER STUDIOS", version: "2.0.0",
  databaseConfigured: Boolean(mongoUri), cloudStorageConfigured: Boolean(r2Configured),
  authenticationConfigured: Boolean(jwtSecret), storage: "Cloudflare R2 + Render Persistent Disk",
}));

router.post("/auth/register", asyncRoute(async (req, res) => {
  if (!requireConfig(res)) return;
  const username = String(req.body?.username || "").trim().toLowerCase();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!/^[a-z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: "Username must be 3-24 characters (letters, numbers, underscore)." });
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "A valid email is required." });
  if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });
  const db = await getDb();
  const users = db.collection("users");
  if (await users.findOne({ $or: [{ username }, { email }] })) return res.status(409).json({ error: "Username or email already exists." });
  const now = new Date();
  const result = await users.insertOne({ username, email, passwordHash: await bcrypt.hash(password, 12), role: "user", createdAt: now, updatedAt: now });
  const token = jwt.sign({ sub: result.insertedId.toString(), username }, jwtSecret, { expiresIn: "7d" });
  return res.status(201).json({ token, user: { id: result.insertedId.toString(), username, email } });
}));

router.post("/auth/login", asyncRoute(async (req, res) => {
  if (!requireConfig(res)) return;
  const login = String(req.body?.login || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const db = await getDb();
  const user = await db.collection("users").findOne({ $or: [{ username: login }, { email: login }] });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ error: "Invalid login or password." });
  const token = jwt.sign({ sub: user._id.toString(), username: user.username }, jwtSecret, { expiresIn: "7d" });
  return res.json({ token, user: { id: user._id.toString(), username: user.username, email: user.email } });
}));

router.get("/auth/me", auth, asyncRoute(async (req, res) => {
  const db = await getDb(); const u = (req as any).user;
  const user = await db.collection("users").findOne({ _id: new ObjectId(u.sub) }, { projection: { passwordHash: 0 } });
  if (!user) return res.status(404).json({ error: "User not found." });
  return res.json({ user: { id: user._id.toString(), username: user.username, email: user.email, role: user.role } });
}));

// Browser uploads directly to R2 using short-lived presigned URLs; credentials never reach the browser.
router.post("/files/presign-upload", auth, asyncRoute(async (req, res) => {
  if (!s3 || !bucket) return res.status(503).json({ error: "Cloudflare R2 is not configured." });
  const filename = String(req.body?.filename || "video.bin").split(/[\\/]/).pop()!.slice(0, 180);
  const contentType = String(req.body?.contentType || "application/octet-stream").slice(0, 120);
  const size = Number(req.body?.size || 0);
  if (!Number.isFinite(size) || size <= 0 || size > 20 * 1024 * 1024 * 1024) return res.status(400).json({ error: "File size must be between 1 byte and 20 GB." });
  const user = (req as any).user;
  const fileId = crypto.randomUUID();
  const key = `users/${user.sub}/uploads/${fileId}/${filename}`;
  const command = new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, Metadata: { ownerid: user.sub, fileid: fileId } });
  const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 900 });
  const db = await getDb();
  await db.collection("files").insertOne({ fileId, ownerId: user.sub, key, filename, contentType, size, status: "pending_upload", createdAt: new Date() });
  return res.json({ fileId, key, uploadUrl, method: "PUT", expiresIn: 900, headers: { "Content-Type": contentType } });
}));

router.post("/files/complete-upload", auth, asyncRoute(async (req, res) => {
  if (!s3 || !bucket) return res.status(503).json({ error: "Cloudflare R2 is not configured." });
  const fileId = String(req.body?.fileId || ""); const user = (req as any).user;
  const db = await getDb(); const files = db.collection("files");
  const file = await files.findOne({ fileId, ownerId: user.sub });
  if (!file) return res.status(404).json({ error: "Upload record not found." });
  const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: file.key }));
  await files.updateOne({ _id: file._id }, { $set: { status: "ready", size: head.ContentLength || file.size, etag: head.ETag, updatedAt: new Date() } });
  return res.json({ ok: true, fileId, filename: file.filename, size: head.ContentLength || file.size });
}));

router.get("/files", auth, asyncRoute(async (req, res) => {
  const db = await getDb(); const user = (req as any).user;
  const files = await db.collection("files").find({ ownerId: user.sub, status: "ready" }, { projection: { key: 0 } }).sort({ createdAt: -1 }).limit(100).toArray();
  return res.json({ files });
}));

router.post("/transfers", auth, asyncRoute(async (req, res) => {
  const user = (req as any).user; const fileId = String(req.body?.fileId || "");
  const recipientName = String(req.body?.recipientUsername || "").trim().toLowerCase();
  if (!fileId || !recipientName) return res.status(400).json({ error: "fileId and recipientUsername are required." });
  const db = await getDb(); const users = db.collection("users");
  const recipient = await users.findOne({ username: recipientName });
  if (!recipient) return res.status(404).json({ error: "Recipient user was not found." });
  if (recipient._id.toString() === user.sub) return res.status(400).json({ error: "You cannot transfer a file to yourself." });
  const file = await db.collection("files").findOne({ fileId, ownerId: user.sub, status: "ready" });
  if (!file) return res.status(404).json({ error: "Ready file not found or you do not own it." });
  const now = new Date();
  const transfer = { transferId: crypto.randomUUID(), fileId, fileOwnerId: user.sub, senderUsername: user.username, recipientId: recipient._id.toString(), recipientUsername: recipient.username, status: "pending", createdAt: now, updatedAt: now };
  await db.collection("transfers").insertOne(transfer);
  await db.collection("notifications").insertOne({ userId: recipient._id.toString(), type: "video_transfer", transferId: transfer.transferId, message: `${user.username} sent you a video.`, read: false, createdAt: now });
  return res.status(201).json({ transferId: transfer.transferId, status: "pending" });
}));

router.get("/transfers", auth, asyncRoute(async (req, res) => {
  const user = (req as any).user; const db = await getDb();
  const transfers = await db.collection("transfers").find({ $or: [{ recipientId: user.sub }, { fileOwnerId: user.sub }] }).sort({ createdAt: -1 }).limit(100).toArray();
  return res.json({ transfers });
}));

router.post("/transfers/:transferId/respond", auth, asyncRoute(async (req, res) => {
  const user = (req as any).user; const accept = req.body?.accept === true;
  const db = await getDb(); const transfers = db.collection("transfers");
  const transfer = await transfers.findOne({ transferId: req.params.transferId, recipientId: user.sub, status: "pending" });
  if (!transfer) return res.status(404).json({ error: "Pending transfer not found." });
  await transfers.updateOne({ _id: transfer._id }, { $set: { status: accept ? "accepted" : "rejected", updatedAt: new Date() } });
  if (accept) {
    const original = await db.collection("files").findOne({ fileId: transfer.fileId, ownerId: transfer.fileOwnerId, status: "ready" });
    if (!original) return res.status(404).json({ error: "Original file is no longer available." });
    await db.collection("fileShares").updateOne({ transferId: transfer.transferId }, { $setOnInsert: { transferId: transfer.transferId, fileId: transfer.fileId, ownerId: transfer.fileOwnerId, recipientId: user.sub, createdAt: new Date() } }, { upsert: true });
  }
  return res.json({ ok: true, status: accept ? "accepted" : "rejected" });
}));

router.get("/transfers/:transferId/download", auth, asyncRoute(async (req, res) => {
  if (!s3 || !bucket) return res.status(503).json({ error: "Cloudflare R2 is not configured." });
  const user = (req as any).user; const db = await getDb();
  const transfer = await db.collection("transfers").findOne({ transferId: req.params.transferId, recipientId: user.sub, status: "accepted" });
  if (!transfer) return res.status(403).json({ error: "Accepted transfer access required." });
  const file = await db.collection("files").findOne({ fileId: transfer.fileId, ownerId: transfer.fileOwnerId, status: "ready" });
  if (!file) return res.status(404).json({ error: "Transferred file is unavailable." });
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: file.key, ResponseContentDisposition: `attachment; filename="${encodeURIComponent(file.filename)}"` }), { expiresIn: 300 });
  return res.json({ downloadUrl: url, expiresIn: 300, filename: file.filename });
}));

router.delete("/files/:fileId", auth, asyncRoute(async (req, res) => {
  if (!s3 || !bucket) return res.status(503).json({ error: "Cloudflare R2 is not configured." });
  const user = (req as any).user; const db = await getDb();
  const file = await db.collection("files").findOne({ fileId: req.params.fileId, ownerId: user.sub });
  if (!file) return res.status(404).json({ error: "File not found." });
  const activeShare = await db.collection("transfers").findOne({ fileId: file.fileId, fileOwnerId: user.sub, status: "accepted" });
  if (activeShare) return res.status(409).json({ error: "This file has accepted transfers. Revoke or retain shares before deletion." });
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: file.key }));
  await db.collection("files").deleteOne({ _id: file._id });
  return res.json({ ok: true });
}));

export default router;
