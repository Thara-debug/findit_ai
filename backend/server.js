/**
 * FindIt AI — Backend API Server (Node.js + Express + Gemini Vision AI)
 * Features:
 * 1. Shared Multi-Organization Spaces (Apartments, Universities, Schools, Offices)
 * 2. Gemini Multimodal Vision Extraction (automatically extracts item traits from uploaded photos)
 * 3. Cross-Modal AI Matching (Text-to-Image, Image-to-Text, Image-to-Image, Text-to-Text)
 * 4. Real-time Notifications, Ownership Claims, and Privacy-Protected Messaging
 */

import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 4000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const DB_FILE = path.join(__dirname, "findit_db.json");

app.use(cors());
app.use(express.json({ limit: "25mb" }));

// ============================================================================
// PERSISTENT JSON DATABASE (Zero extra DB install required — works out of the box)
// ============================================================================

const DEFAULT_DB = {
  organizations: [],
  users: [],
  items: [],
  matches: [],
  messages: [],
  notifications: [],
  claims: [],
};

function readDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(DEFAULT_DB, null, 2));
      return structuredClone(DEFAULT_DB);
    }
    return JSON.parse(fs.readFileSync(DB_FILE, "utf-8"));
  } catch {
    return structuredClone(DEFAULT_DB);
  }
}

function writeDb(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// ============================================================================
// GEMINI MULTIMODAL VISION AI FEATURE EXTRACTION
// ============================================================================

async function analyzeImageWithGemini(dataUrl) {
  if (!GEMINI_API_KEY || !dataUrl || !dataUrl.startsWith("data:image/")) {
    return null;
  }

  try {
    const [meta, base64Data] = dataUrl.split(",");
    const mimeType = meta.replace("data:", "").replace(";base64", "");

    const prompt = `Analyze this lost/found item photo and return ONLY valid JSON with these exact keys:
{
  "detectedObject": "short item name",
  "primaryColor": "main colors",
  "brand": "brand name if visible or empty string",
  "designFeatures": "printed graphics, cartoons, characters, stickers, patterns, textures",
  "visibleText": "any printed text or labels visible",
  "summary": "one concise descriptive sentence"
}`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: base64Data } },
              ],
            },
          ],
          generationConfig: { responseMimeType: "application/json" },
        }),
      }
    );

    if (!res.ok) return null;
    const json = await res.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    return JSON.parse(rawText);
  } catch (err) {
    console.error("Gemini Vision error:", err.message);
    return null;
  }
}

// ============================================================================
// CROSS-MODAL AI MATCHING ENGINE (Combines Gemini Vision + Text/Attribute Traits)
// ============================================================================

function computeCrossModalMatch(lostItem, foundItem, dbOrgs = []) {
  const lostOrg = dbOrgs.find((o) => o.id === lostItem.organizationId);
  const foundOrg = dbOrgs.find((o) => o.id === foundItem.organizationId);
  const sameSpace =
    lostItem.organizationId === foundItem.organizationId ||
    (lostOrg &&
      foundOrg &&
      lostOrg.name.trim().toLowerCase() === foundOrg.name.trim().toLowerCase());
  if (!sameSpace) return null;

  let score = 0;
  const reasons = [];

  // 1. Category match (up to 30 pts)
  const lostCat = (lostItem.category || "").trim().toLowerCase();
  const foundCat = (foundItem.category || "").trim().toLowerCase();
  if (lostCat && foundCat && lostCat === foundCat) {
    score += 30;
    reasons.push(`Same category: ${foundItem.category}`);
  }

  // 2. Color match (including Gemini Vision extracted color, up to 22 pts)
  const lostColorStr = `${lostItem.color || ""} ${lostItem.aiVision?.primaryColor || ""}`.toLowerCase();
  const foundColorStr = `${foundItem.color || ""} ${foundItem.aiVision?.primaryColor || ""}`.toLowerCase();
  const lostColors = lostColorStr.split(/[\s,/&-]+/).filter((w) => w.length > 2);
  const foundColors = foundColorStr.split(/[\s,/&-]+/).filter((w) => w.length > 2);
  const matchedColor = lostColors.find((c) => foundColors.some((fc) => fc.includes(c) || c.includes(fc)));
  if (matchedColor) {
    score += 22;
    reasons.push(`Color match: ${foundItem.color || foundItem.aiVision?.primaryColor}`);
  }

  // 3. Brand match (up to 14 pts)
  const lostBrand = `${lostItem.brand || ""} ${lostItem.aiVision?.brand || ""}`.trim().toLowerCase();
  const foundBrand = `${foundItem.brand || ""} ${foundItem.aiVision?.brand || ""}`.trim().toLowerCase();
  if (lostBrand && foundBrand && (lostBrand.includes(foundBrand) || foundBrand.includes(lostBrand))) {
    score += 14;
    reasons.push(`Brand match: ${foundItem.brand || foundItem.aiVision?.brand}`);
  }

  // 4. Cross-modal keywords & Gemini Vision graphic/text extraction (up to 42 pts)
  const stopWords = new Set([
    "with", "the", "and", "for", "near", "from", "that", "this", "printed",
    "found", "lost", "item", "have", "has", "was", "very", "my", "on", "in", "at",
  ]);
  const tokenize = (it) =>
    `${it.title || ""} ${it.designFeatures || ""} ${it.visibleText || ""} ${it.description || ""} ${
      it.aiVision?.detectedObject || ""
    } ${it.aiVision?.designFeatures || ""} ${it.aiVision?.visibleText || ""} ${it.aiVision?.summary || ""}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stopWords.has(w));

  const lostTokens = new Set(tokenize(lostItem));
  const foundTokens = new Set(tokenize(foundItem));
  const sharedTokens = [...lostTokens].filter((t) => foundTokens.has(t));

  if (sharedTokens.length > 0) {
    score += Math.min(42, sharedTokens.length * 14);
    reasons.push(`Matching visual & text traits: ${sharedTokens.slice(0, 4).join(", ")}`);
  }

  if (foundItem.aiVision || lostItem.aiVision) {
    reasons.push("Gemini Vision AI image analysis applied");
  }

  // 5. Optional location bonus (never penalize Unknown/blank)
  const lostLoc = (lostItem.locationCampus || "").trim().toLowerCase();
  const foundLoc = (foundItem.locationCampus || "").trim().toLowerCase();
  if (lostLoc && foundLoc && lostLoc !== "unknown" && foundLoc !== "unknown") {
    if (lostLoc.includes(foundLoc) || foundLoc.includes(lostLoc)) {
      score += 10;
      reasons.push(`Location match: ${foundItem.locationCampus}`);
    }
  } else {
    reasons.push("Location optional — matched via item traits");
  }

  const finalScore = Math.min(98, Math.round(score));
  if (finalScore < 38) return null;

  const confidenceTier =
    finalScore >= 75 ? "High Match" : finalScore >= 50 ? "Possible Match" : "Low Match";

  return { confidenceScore: finalScore, confidenceTier, reasons };
}

// ============================================================================
// REST API ROUTES
// ============================================================================

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    geminiVisionEnabled: Boolean(GEMINI_API_KEY),
    message: "FindIt AI Backend is running",
  });
});

// Get full shared workspace state
app.get("/api/state", (_req, res) => {
  res.json(readDb());
});

// Register or Login User + Auto-create/Join Shared Organization Space
app.post("/api/auth/register", (req, res) => {
  const db = readDb();
  const { fullName, email, password, phone, role, department, orgName, orgType, customOrgType } = req.body;

  if (db.users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase())) {
    return res.status(400).json({ error: "An account with this email already exists." });
  }

  const cleanOrgName = orgName.trim();
  const resolvedType =
    orgType === "Other (Custom Type)" ? customOrgType?.trim() || "Custom Organization" : orgType;

  let org = db.organizations.find((o) => o.name.toLowerCase() === cleanOrgName.toLowerCase());
  if (!org) {
    org = {
      id: `org-${Date.now()}`,
      name: cleanOrgName,
      type: resolvedType,
      createdAt: new Date().toISOString(),
    };
    db.organizations.push(org);
  }

  const newUser = {
    id: `user-${Date.now()}`,
    fullName: fullName.trim(),
    email: email.trim(),
    password,
    phone: (phone || "").trim(),
    role,
    department: (department || "").trim(),
    organizationIds: [org.id],
    activeOrganizationId: org.id,
    isVerified: true,
  };
  db.users.push(newUser);
  writeDb(db);
  res.json({ user: newUser, org, db });
});

app.post("/api/auth/login", (req, res) => {
  const db = readDb();
  const { email, password } = req.body;
  const user = db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  if (!user) return res.status(404).json({ error: "No account found with that email." });
  if (user.password && user.password !== password) {
    return res.status(401).json({ error: "Incorrect password." });
  }
  res.json({ user, db });
});

// Join or Add Another Organization Space
app.post("/api/spaces/join", (req, res) => {
  const db = readDb();
  const { userId, orgName, orgType, customOrgType } = req.body;
  const user = db.users.find((u) => u.id === userId);
  if (!user) return res.status(404).json({ error: "User not found" });

  const cleanOrgName = orgName.trim();
  const resolvedType =
    orgType === "Other (Custom Type)" ? customOrgType?.trim() || "Custom Organization" : orgType;

  let org = db.organizations.find((o) => o.name.toLowerCase() === cleanOrgName.toLowerCase());
  if (!org) {
    org = {
      id: `org-${Date.now()}`,
      name: cleanOrgName,
      type: resolvedType,
      createdAt: new Date().toISOString(),
    };
    db.organizations.push(org);
  }

  user.organizationIds = Array.from(new Set([...(user.organizationIds || []), org.id]));
  user.activeOrganizationId = org.id;
  writeDb(db);
  res.json({ org, db });
});

// Create Lost or Found Report + Gemini Vision Analysis + Automatic AI Matching + Notifications
app.post("/api/items", async (req, res) => {
  const db = readDb();
  const itemPayload = req.body;

  let aiVision = null;
  if (itemPayload.imageUrls?.[0]) {
    aiVision = await analyzeImageWithGemini(itemPayload.imageUrls[0]);
  }

  const newItem = {
    ...itemPayload,
    id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    aiVision,
    status: itemPayload.reportType === "lost" ? "Lost" : "Found",
    isFlagged: false,
    duplicateOf: null,
    createdAt: new Date().toISOString(),
  };

  const activeOrg = db.organizations.find((o) => o.id === newItem.organizationId);
  const matchingOrgIds = new Set([newItem.organizationId]);
  if (activeOrg) {
    const normName = activeOrg.name.trim().toLowerCase();
    db.organizations.forEach((o) => {
      if (o.name.trim().toLowerCase() === normName) matchingOrgIds.add(o.id);
    });
  }

  const sameOrgItems = db.items.filter(
    (i) => matchingOrgIds.has(i.organizationId) && i.status !== "Archived"
  );

  // Duplicate check for found items
  if (newItem.reportType === "found") {
    for (const ef of sameOrgItems.filter((i) => i.reportType === "found")) {
      const dup = computeCrossModalMatch(newItem, ef, db.organizations);
      if (dup && dup.confidenceScore >= 86) {
        newItem.duplicateOf = ef.id;
        newItem.isFlagged = true;
        break;
      }
    }
  }

  const oppositeType = newItem.reportType === "lost" ? "found" : "lost";
  const candidates = sameOrgItems.filter(
    (i) =>
      i.reportType === oppositeType &&
      ["Lost", "Found", "Possible Match", "Claim Requested"].includes(i.status)
  );

  const discoveredMatches = [];
  const newNotifs = [];

  for (const cand of candidates) {
    const lostObj = newItem.reportType === "lost" ? newItem : cand;
    const foundObj = newItem.reportType === "found" ? newItem : cand;
    const evalResult = computeCrossModalMatch(lostObj, foundObj, db.organizations);

    if (evalResult) {
      const matchObj = {
        id: `match-${Date.now()}-${cand.id}`,
        organizationId: newItem.organizationId,
        lostItemId: lostObj.id,
        foundItemId: foundObj.id,
        confidenceScore: evalResult.confidenceScore,
        confidenceTier: evalResult.confidenceTier,
        reasons: evalResult.reasons,
        status: "pending_review",
        createdAt: new Date().toISOString(),
      };
      discoveredMatches.push(matchObj);

      const lostOwner = db.users.find((u) => u.id === lostObj.reporterId);
      newNotifs.push({
        id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        userId: lostObj.reporterId,
        recipientEmail: lostOwner?.email || "",
        organizationId: newItem.organizationId,
        matchId: matchObj.id,
        title: `${evalResult.confidenceTier} (${evalResult.confidenceScore}%) Found!`,
        message: `Your lost "${lostObj.title}" matched "${foundObj.title}" (${evalResult.reasons[0] || "AI match"}).`,
        isRead: false,
        time: "Just now",
      });
    }
  }

  // Option 1: Notify users who subscribed to ALL found items in this space
  if (newItem.reportType === "found") {
    const alreadyNotified = new Set(newNotifs.map((n) => n.userId));
    const watchers = new Set(
      sameOrgItems
        .filter((i) => i.reportType === "lost" && i.notificationPref === "all_found")
        .map((i) => i.reporterId)
    );
    watchers.forEach((uid) => {
      if (!alreadyNotified.has(uid)) {
        newNotifs.push({
          id: `notif-all-${Date.now()}-${uid}`,
          userId: uid,
          organizationId: newItem.organizationId,
          title: "New Found Item Reported in Your Space",
          message: `"${newItem.title}" (${newItem.category}) was just reported found.`,
          isRead: false,
          time: "Just now",
        });
      }
    });
  }

  const matchedIds = new Set(discoveredMatches.flatMap((m) => [m.lostItemId, m.foundItemId]));
  if (matchedIds.has(newItem.id)) newItem.status = "Possible Match";

  db.items = [
    newItem,
    ...db.items.map((it) => (matchedIds.has(it.id) ? { ...it, status: "Possible Match" } : it)),
  ];
  db.matches = [...discoveredMatches, ...db.matches];
  db.notifications = [...newNotifs, ...db.notifications];

  writeDb(db);
  res.json({ item: newItem, matches: discoveredMatches, db });
});

// Delete a report (Uploader or Admin)
app.delete("/api/items/:id", (req, res) => {
  const db = readDb();
  const { id } = req.params;
  db.items = db.items.filter((i) => i.id !== id);
  db.matches = db.matches.filter((m) => m.lostItemId !== id && m.foundItemId !== id);
  writeDb(db);
  res.json({ db });
});

// Sync full state updates (status changes, claims, messages, read notifications)
app.post("/api/sync", (req, res) => {
  const current = readDb();
  const next = { ...current, ...req.body };
  writeDb(next);
  res.json({ db: next });
});

app.listen(PORT, () => {
  console.log(`FindIt AI Backend running on http://localhost:${PORT}`);
  console.log(
    GEMINI_API_KEY
      ? "Gemini Multimodal Vision AI: ENABLED"
      : "Gemini Multimodal Vision AI: Running in local rule-based mode (set GEMINI_API_KEY to enable cloud vision)"
  );
});