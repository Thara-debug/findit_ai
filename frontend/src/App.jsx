import React, { useState, useMemo, useEffect } from "react";
import {
  Search,
  Upload,
  FileText,
  Sparkles,
  Bell,
  ShieldAlert,
  ShieldCheck,
  MapPin,
  MessageSquare,
  CheckCircle2,
  X,
  Menu,
  Building2,
  Lock,
  Send,
  Star,
  Archive,
  Trash2,
  Flag,
  ArrowRight,
  LogOut,
  Plus,
  Server,
} from "lucide-react";

// ============================================================================
// CONSTANTS & STORAGE HELPERS
// ============================================================================

const CATEGORIES = [
  "ID Cards",
  "Wallets and Purses",
  "Mobile Phones",
  "Laptops and Electronics",
  "Books and Notebooks",
  "Keys",
  "Bags",
  "Watches and Accessories",
  "Water Bottles",
  "Clothing",
  "Stationery",
  "Other",
];

const ORG_TYPES = [
  "Apartment / Residential Community",
  "University / College",
  "School",
  "Office / Workplace",
  "Other (Custom Type)",
];

const STORAGE_KEYS = {
  ORGS: "findit_ai_orgs_v2",
  USERS: "findit_ai_users_v2",
  SESSION: "findit_ai_session_v2",
  ITEMS: "findit_ai_items_v2",
  MATCHES: "findit_ai_matches_v2",
  MESSAGES: "findit_ai_messages_v2",
  NOTIFS: "findit_ai_notifs_v2",
  CLAIMS: "findit_ai_claims_v2",
};

const API_BASE = (() => {
  try {
    if (typeof window !== "undefined" && window.__FINDIT_API_URL__) {
      return window.__FINDIT_API_URL__.replace(/\/+$/, "");
    }
    const viteEnvUrl = import.meta?.env?.VITE_API_URL;
    if (viteEnvUrl) {
      return viteEnvUrl.replace(/\/+$/, "");
    }
  } catch {
    // Fallback below
  }
  return "http://localhost:4000/api";
})();

function loadState(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveState(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors for large base64 images
  }
}

// Automatically compress camera/gallery photos (~60KB) for fast mobile uploads & AI vision
function compressImageFile(file, maxDim = 850, quality = 0.78) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL("image/jpeg", quality));
        } catch {
          resolve(reader.result);
        }
      };
      img.onerror = () => resolve(reader.result);
      img.src = reader.result;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

// ============================================================================
// CLIENT-SIDE IMAGE VISUAL SIGNATURE & CROSS-MODAL AI MATCHER (FALLBACK)
// ============================================================================

function extractImageSignature(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const size = 24;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let rSum = 0,
          gSum = 0,
          bSum = 0;
        const grid = [];
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i],
            g = data[i + 1],
            b = data[i + 2];
          rSum += r;
          gSum += g;
          bSum += b;
          grid.push([r, g, b]);
        }
        const totalPixels = size * size;
        const avgR = Math.round(rSum / totalPixels);
        const avgG = Math.round(gSum / totalPixels);
        const avgB = Math.round(bSum / totalPixels);

        resolve({
          avgRgb: [avgR, avgG, avgB],
          grid,
          aspectRatio: Number((img.width / Math.max(1, img.height)).toFixed(2)),
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function compareVisualSignatures(sigA, sigB) {
  if (!sigA || !sigB || !sigA.grid || !sigB.grid) return 0;
  let diffSum = 0;
  const len = Math.min(sigA.grid.length, sigB.grid.length);
  for (let i = 0; i < len; i++) {
    const [r1, g1, b1] = sigA.grid[i];
    const [r2, g2, b2] = sigB.grid[i];
    const dist = Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
    diffSum += dist / 441.67;
  }
  const avgDiff = diffSum / len;
  return Math.max(0, Math.min(1, 1 - avgDiff));
}

function computeLocalAiMatch(lostItem, foundItem) {
  if (lostItem.organizationId !== foundItem.organizationId) return null;

  let score = 0;
  const reasons = [];

  const lostCat = (lostItem.category || "").trim().toLowerCase();
  const foundCat = (foundItem.category || "").trim().toLowerCase();
  if (lostCat && foundCat && lostCat === foundCat) {
    score += 30;
    reasons.push(`Same category: ${foundItem.category}`);
  } else if (
    (lostCat.includes("electronic") || lostCat.includes("phone") || lostCat.includes("laptop")) &&
    (foundCat.includes("electronic") || foundCat.includes("phone") || foundCat.includes("laptop"))
  ) {
    score += 18;
    reasons.push(`Related category: ${foundItem.category}`);
  }

  const lostColors = (lostItem.color || "")
    .toLowerCase()
    .split(/[\s,/&-]+/)
    .filter((w) => w.length > 2);
  const foundColors = (foundItem.color || "")
    .toLowerCase()
    .split(/[\s,/&-]+/)
    .filter((w) => w.length > 2);
  const matchedColor = lostColors.find((c) =>
    foundColors.some((fc) => fc.includes(c) || c.includes(fc))
  );
  if (matchedColor) {
    score += 22;
    reasons.push(`Color match: ${foundItem.color}`);
  }

  const lostBrand = (lostItem.brand || "").trim().toLowerCase();
  const foundBrand = (foundItem.brand || "").trim().toLowerCase();
  if (lostBrand && foundBrand && (lostBrand.includes(foundBrand) || foundBrand.includes(lostBrand))) {
    score += 14;
    reasons.push(`Brand match: ${foundItem.brand}`);
  }

  const stopWords = new Set([
    "with",
    "the",
    "and",
    "for",
    "near",
    "from",
    "that",
    "this",
    "printed",
    "found",
    "lost",
    "item",
    "have",
    "has",
    "was",
    "very",
    "my",
    "on",
    "in",
    "at",
  ]);
  const tokenize = (it) =>
    `${it.title || ""} ${it.designFeatures || ""} ${it.visibleText || ""} ${it.description || ""}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stopWords.has(w));

  const lostTokens = new Set(tokenize(lostItem));
  const foundTokens = new Set(tokenize(foundItem));
  const sharedTokens = [...lostTokens].filter((t) => foundTokens.has(t));

  if (sharedTokens.length > 0) {
    const pts = Math.min(38, sharedTokens.length * 14);
    score += pts;
    reasons.push(`Matching keywords & traits: ${sharedTokens.slice(0, 4).join(", ")}`);
  }

  if (lostItem.visualSig && foundItem.visualSig) {
    const sim = compareVisualSignatures(lostItem.visualSig, foundItem.visualSig);
    if (sim >= 0.62) {
      const imgPts = Math.round((sim - 0.5) * 48);
      score += Math.max(8, imgPts);
      reasons.push(`Photo visual similarity (${Math.round(sim * 100)}%)`);
    }
  } else if (
    (lostItem.imageUrls?.length > 0 && !foundItem.imageUrls?.length) ||
    (!lostItem.imageUrls?.length && foundItem.imageUrls?.length > 0)
  ) {
    reasons.push("Cross-modal comparison (Description ↔ Photo)");
  }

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

  let confidenceTier = "Low Match";
  if (finalScore >= 75) confidenceTier = "High Match";
  else if (finalScore >= 50) confidenceTier = "Possible Match";

  return {
    confidenceScore: finalScore,
    confidenceTier,
    reasons,
  };
}

// ============================================================================
// MAIN APPLICATION
// ============================================================================

export default function App() {
  const [organizations, setOrganizations] = useState(() => loadState(STORAGE_KEYS.ORGS, []));
  const [users, setUsers] = useState(() => loadState(STORAGE_KEYS.USERS, []));
  const [currentUserId, setCurrentUserId] = useState(() => loadState(STORAGE_KEYS.SESSION, null));
  const [items, setItems] = useState(() => loadState(STORAGE_KEYS.ITEMS, []));
  const [matches, setMatches] = useState(() => loadState(STORAGE_KEYS.MATCHES, []));
  const [messages, setMessages] = useState(() => loadState(STORAGE_KEYS.MESSAGES, []));
  const [notifications, setNotifications] = useState(() => loadState(STORAGE_KEYS.NOTIFS, []));
  const [claims, setClaims] = useState(() => loadState(STORAGE_KEYS.CLAIMS, []));

  const [activePage, setActivePage] = useState("home");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifDrawerOpen, setNotifDrawerOpen] = useState(false);
  const [addSpaceModalOpen, setAddSpaceModalOpen] = useState(false);
  const [backendConnected, setBackendConnected] = useState(false);
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [toast, setToast] = useState(null);

  const [activeChatMatchId, setActiveChatMatchId] = useState(null);
  const [chatInput, setChatInput] = useState("");
  const [claimTargetMatch, setClaimTargetMatch] = useState(null);
  const [ownershipProofInput, setOwnershipProofInput] = useState("");
  const [feedbackTargetItem, setFeedbackTargetItem] = useState(null);
  const [feedbackRating, setFeedbackRating] = useState(5);
  const [feedbackText, setFeedbackText] = useState("");

  useEffect(() => saveState(STORAGE_KEYS.ORGS, organizations), [organizations]);
  useEffect(() => saveState(STORAGE_KEYS.USERS, users), [users]);
  useEffect(() => saveState(STORAGE_KEYS.SESSION, currentUserId), [currentUserId]);
  useEffect(() => saveState(STORAGE_KEYS.ITEMS, items), [items]);
  useEffect(() => saveState(STORAGE_KEYS.MATCHES, matches), [matches]);
  useEffect(() => saveState(STORAGE_KEYS.MESSAGES, messages), [messages]);
  useEffect(() => saveState(STORAGE_KEYS.NOTIFS, notifications), [notifications]);
  useEffect(() => saveState(STORAGE_KEYS.CLAIMS, claims), [claims]);

  useEffect(() => {
    let active = true;
    const syncFromBackend = async () => {
      if (isSubmittingReport) return;
      try {
        const res = await fetch(`${API_BASE}/state`);
        if (!res.ok) return;
        const db = await res.json();
        if (!active || isSubmittingReport) return;
        setBackendConnected(true);
        if (db.organizations?.length) setOrganizations(db.organizations);
        if (db.users?.length) setUsers(db.users);
        if (Array.isArray(db.items) && (db.items.length > 0 || db.users?.length > 0)) {
          setItems(db.items);
        }
        if (Array.isArray(db.matches)) setMatches(db.matches);
        if (Array.isArray(db.messages)) setMessages(db.messages);
        if (Array.isArray(db.notifications)) setNotifications(db.notifications);
        if (Array.isArray(db.claims)) setClaims(db.claims);
      } catch {
        if (active) setBackendConnected(false);
      }
    };
    syncFromBackend();
    const interval = setInterval(syncFromBackend, 5000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [isSubmittingReport]);

  const pushSyncToBackend = async (partialState) => {
    try {
      const res = await fetch(`${API_BASE}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partialState),
      });
      if (res.ok) setBackendConnected(true);
    } catch {
      // Fallback to localStorage seamlessly
    }
  };

  const showToast = (msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4500);
  };

  const currentUser = useMemo(
    () => users.find((u) => u.id === currentUserId) || null,
    [users, currentUserId]
  );

  const activeOrgId = useMemo(() => {
    if (!currentUser) return null;
    if (
      currentUser.activeOrganizationId &&
      currentUser.organizationIds?.includes(currentUser.activeOrganizationId)
    ) {
      return currentUser.activeOrganizationId;
    }
    return currentUser.organizationIds?.[0] || null;
  }, [currentUser]);

  const currentOrg = useMemo(
    () => organizations.find((o) => o.id === activeOrgId) || null,
    [organizations, activeOrgId]
  );

  // Resolve all org IDs sharing the same normalized space name so phone & laptop always stay unified
  const activeSpaceOrgIds = useMemo(() => {
    if (!currentOrg) return new Set(activeOrgId ? [activeOrgId] : []);
    const norm = currentOrg.name.trim().toLowerCase();
    const matchingIds = organizations
      .filter((o) => o.name.trim().toLowerCase() === norm)
      .map((o) => o.id);
    if (activeOrgId) matchingIds.push(activeOrgId);
    return new Set(matchingIds);
  }, [organizations, currentOrg, activeOrgId]);

  const userJoinedOrgs = useMemo(() => {
    if (!currentUser) return [];
    const seenNames = new Set();
    return organizations.filter((o) => {
      if (!(currentUser.organizationIds || []).includes(o.id)) return false;
      const key = o.name.trim().toLowerCase();
      if (seenNames.has(key)) return false;
      seenNames.add(key);
      return true;
    });
  }, [organizations, currentUser]);

  const resolveOrCreateOrganization = (orgNameRaw, orgTypeRaw, customOrgTypeRaw, currentOrgsList = organizations) => {
    const cleanName = orgNameRaw.trim();
    const resolvedType =
      orgTypeRaw === "Other (Custom Type)"
        ? customOrgTypeRaw.trim() || "Custom Organization"
        : orgTypeRaw;

    const existing = currentOrgsList.find(
      (o) => o.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (existing) return { org: existing, nextOrgs: currentOrgsList };

    const newOrg = {
      id: `org-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      type: resolvedType,
      createdAt: new Date().toISOString(),
    };
    const nextOrgs = [...currentOrgsList, newOrg];
    setOrganizations(nextOrgs);
    return { org: newOrg, nextOrgs };
  };

  const handleSwitchSpace = (orgId) => {
    if (!currentUser) return;
    const nextUsers = users.map((u) =>
      u.id === currentUser.id ? { ...u, activeOrganizationId: orgId } : u
    );
    setUsers(nextUsers);
    pushSyncToBackend({ users: nextUsers });
    const target = organizations.find((o) => o.id === orgId);
    if (target) showToast(`Switched workspace to ${target.name}`);
  };

  const handleJoinAnotherSpace = ({ orgName, orgType, customOrgType }) => {
    if (!currentUser) return;
    const { org, nextOrgs } = resolveOrCreateOrganization(orgName, orgType, customOrgType);
    const nextUsers = users.map((u) => {
      if (u.id !== currentUser.id) return u;
      const nextIds = Array.from(new Set([...(u.organizationIds || []), org.id]));
      return {
        ...u,
        organizationIds: nextIds,
        activeOrganizationId: org.id,
      };
    });
    setUsers(nextUsers);
    pushSyncToBackend({ organizations: nextOrgs, users: nextUsers });
    setAddSpaceModalOpen(false);
    showToast(`Joined & switched to ${org.name}!`);
  };

  const handleRegister = async ({
    fullName,
    email,
    password,
    phone,
    role,
    department,
    orgName,
    orgType,
    customOrgType,
  }) => {
    try {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          email,
          password,
          phone,
          role,
          department,
          orgName,
          orgType,
          customOrgType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || "Unable to create account.";
      }
      setBackendConnected(true);
      setOrganizations(data.db.organizations);
      setUsers(data.db.users);
      setItems(data.db.items || []);
      setMatches(data.db.matches || []);
      setNotifications(data.db.notifications || []);
      setCurrentUserId(data.user.id);
      setActivePage("home");
      showToast(`Welcome, ${data.user.fullName}! Entered ${data.org.name}.`);
      return null;
    } catch {
      const existingUser = users.find(
        (u) => u.email.trim().toLowerCase() === email.trim().toLowerCase()
      );
      if (existingUser) {
        return "An account with this email already exists. Please Sign In instead.";
      }
      const { org, nextOrgs } = resolveOrCreateOrganization(orgName, orgType, customOrgType);
      const newUser = {
        id: `user-${Date.now()}`,
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        phone: phone.trim(),
        role,
        department: department.trim(),
        organizationIds: [org.id],
        activeOrganizationId: org.id,
        isVerified: true,
      };
      const nextUsers = [...users, newUser];
      setUsers(nextUsers);
      pushSyncToBackend({ organizations: nextOrgs, users: nextUsers });
      setCurrentUserId(newUser.id);
      setActivePage("home");
      showToast(`Welcome, ${newUser.fullName}! Entered ${org.name}.`);
      return null;
    }
  };

  const handleLogin = async ({ email, password }) => {
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || "Unable to sign in.";
      }
      setBackendConnected(true);
      setOrganizations(data.db.organizations || []);
      setUsers(data.db.users || []);
      setItems(data.db.items || []);
      setMatches(data.db.matches || []);
      setNotifications(data.db.notifications || []);
      setCurrentUserId(data.user.id);
      setActivePage("home");
      showToast(`Signed in as ${data.user.fullName}`);
      return null;
    } catch {
      const found = users.find((u) => u.email.trim().toLowerCase() === email.trim().toLowerCase());
      if (!found) {
        return "No account found with that email. Please create an account first.";
      }
      if (found.password && found.password !== password) {
        return "Incorrect password. Please try again.";
      }
      setCurrentUserId(found.id);
      setActivePage("home");
      showToast(`Signed in as ${found.fullName}`);
      return null;
    }
  };

  const orgItems = useMemo(
    () => items.filter((i) => activeSpaceOrgIds.has(i.organizationId) && i.status !== "Archived"),
    [items, activeSpaceOrgIds]
  );

  const orgMatches = useMemo(
    () => matches.filter((m) => activeSpaceOrgIds.has(m.organizationId)),
    [matches, activeSpaceOrgIds]
  );

  const userNotifications = useMemo(
    () =>
      notifications.filter(
        (n) =>
          currentUser &&
          (n.userId === currentUser.id ||
            (n.recipientEmail &&
              currentUser.email &&
              n.recipientEmail.toLowerCase() === currentUser.email.toLowerCase())) &&
          (!n.organizationId || activeSpaceOrgIds.has(n.organizationId))
      ),
    [notifications, currentUser, activeSpaceOrgIds]
  );

  const unreadNotifCount = userNotifications.filter((n) => !n.isRead).length;

  const handleCreateReport = async (newItemData) => {
    if (!currentUser || !activeOrgId || isSubmittingReport) return;
    setIsSubmittingReport(true);

    try {
      const res = await fetch(`${API_BASE}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...newItemData,
          organizationId: activeOrgId,
          reporterId: currentUser.id,
          reporterName: currentUser.fullName,
        }),
      });
      if (res.ok) {
        setBackendConnected(true);
        const { matches: foundMatches, db } = await res.json();
        setItems(db.items);
        setMatches(db.matches);
        setNotifications(db.notifications);
        // Ensure server also retains current user & org if Render woke from cold start
        if (currentOrg && (!db.organizations?.some((o) => o.id === currentOrg.id) || !db.users?.some((u) => u.id === currentUser.id))) {
          const mergedOrgs = db.organizations?.some((o) => o.id === currentOrg.id)
            ? db.organizations
            : [...(db.organizations || []), currentOrg];
          const mergedUsers = db.users?.some((u) => u.id === currentUser.id)
            ? db.users
            : [...(db.users || []), currentUser];
          setOrganizations(mergedOrgs);
          setUsers(mergedUsers);
          pushSyncToBackend({ organizations: mergedOrgs, users: mergedUsers });
        }
        if (foundMatches?.length > 0) {
          showToast(
            `AI Match Found (${foundMatches[0].confidenceScore}% ${foundMatches[0].confidenceTier})! Notification sent.`
          );
          setActivePage("matches");
        } else {
          showToast("Report saved! AI will notify you automatically when matched.");
          setActivePage("dashboard");
        }
        return;
      }
    } catch {
      // Fall through to instant client-side AI matcher if offline
    } finally {
      setIsSubmittingReport(false);
    }

    let visualSig = null;
    if (newItemData.imageUrls?.[0]) {
      visualSig = await extractImageSignature(newItemData.imageUrls[0]);
    }

    const newItem = {
      ...newItemData,
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      organizationId: activeOrgId,
      reporterId: currentUser.id,
      reporterName: currentUser.fullName,
      visualSig,
      status: newItemData.reportType === "lost" ? "Lost" : "Found",
      isFlagged: false,
      duplicateOf: null,
      createdAt: new Date().toISOString(),
    };

    if (newItem.reportType === "found") {
      const existingFound = orgItems.filter((i) => i.reportType === "found");
      for (const ef of existingFound) {
        const dup = computeLocalAiMatch(newItem, ef);
        if (dup && dup.confidenceScore >= 86) {
          newItem.duplicateOf = ef.id;
          newItem.isFlagged = true;
          break;
        }
      }
    }

    const oppositeType = newItem.reportType === "lost" ? "found" : "lost";
    const candidates = orgItems.filter(
      (i) =>
        i.reportType === oppositeType &&
        ["Lost", "Found", "Possible Match", "Claim Requested"].includes(i.status)
    );

    const discoveredMatches = [];
    const newNotifs = [];

    for (const cand of candidates) {
      const lostObj = newItem.reportType === "lost" ? newItem : cand;
      const foundObj = newItem.reportType === "found" ? newItem : cand;

      const evalResult = computeLocalAiMatch(lostObj, foundObj);

      if (evalResult) {
        const matchObj = {
          id: `match-${Date.now()}-${cand.id}`,
          organizationId: activeOrgId,
          lostItemId: lostObj.id,
          foundItemId: foundObj.id,
          confidenceScore: evalResult.confidenceScore,
          confidenceTier: evalResult.confidenceTier,
          reasons: evalResult.reasons,
          status: "pending_review",
          createdAt: new Date().toISOString(),
        };
        discoveredMatches.push(matchObj);

        newNotifs.push({
          id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId: lostObj.reporterId,
          organizationId: activeOrgId,
          matchId: matchObj.id,
          title: `${evalResult.confidenceTier} (${evalResult.confidenceScore}%) Found!`,
          message: `Your lost "${lostObj.title}" matched "${foundObj.title}" (${evalResult.reasons[0] || "AI attribute match"}).`,
          isRead: false,
          time: "Just now",
        });
      }
    }

    if (newItem.reportType === "found") {
      const alreadyNotifiedUsers = new Set(newNotifs.map((n) => n.userId));
      const allFoundWatchers = new Set(
        orgItems
          .filter(
            (i) =>
              i.reportType === "lost" &&
              i.notificationPref === "all_found" &&
              ["Lost", "Possible Match"].includes(i.status)
          )
          .map((i) => i.reporterId)
      );

      allFoundWatchers.forEach((watcherId) => {
        if (!alreadyNotifiedUsers.has(watcherId)) {
          newNotifs.push({
            id: `notif-all-${Date.now()}-${watcherId}`,
            userId: watcherId,
            organizationId: activeOrgId,
            title: `New Found Item in ${currentOrg?.name || "Your Space"}`,
            message: `"${newItem.title}" (${newItem.category}) was just reported found${
              newItem.locationCampus && newItem.locationCampus !== "Unknown"
                ? ` near ${newItem.locationCampus}`
                : ""
            }.`,
            isRead: false,
            time: "Just now",
          });
        }
      });
    }

    const matchedItemIds = new Set(
      discoveredMatches.flatMap((m) => [m.lostItemId, m.foundItemId])
    );

    if (matchedItemIds.has(newItem.id)) {
      newItem.status = "Possible Match";
    }

    setItems((prev) => [
      newItem,
      ...prev.map((it) => (matchedItemIds.has(it.id) ? { ...it, status: "Possible Match" } : it)),
    ]);

    if (newNotifs.length > 0) {
      setNotifications((prev) => [...newNotifs, ...prev]);
    }

    if (discoveredMatches.length > 0) {
      setMatches((prev) => [...discoveredMatches, ...prev]);
      showToast(
        `AI Match Found (${discoveredMatches[0].confidenceScore}% ${discoveredMatches[0].confidenceTier})! Notification sent.`
      );
      setActivePage("matches");
    } else {
      showToast(
        newNotifs.length > 0
          ? "Report submitted & community notifications sent!"
          : "Report saved! AI will notify you automatically when a matching item is reported."
      );
      setActivePage("dashboard");
    }
  };

  const handleDeleteItem = async (itemId) => {
    const target = items.find((i) => i.id === itemId);
    if (!target) return;

    try {
      await fetch(`${API_BASE}/items/${itemId}`, { method: "DELETE" });
    } catch {
      // Fallback to local state update
    }

    const removedMatchIds = new Set(
      matches.filter((m) => m.lostItemId === itemId || m.foundItemId === itemId).map((m) => m.id)
    );

    setItems((prev) => prev.filter((i) => i.id !== itemId));
    setMatches((prev) => prev.filter((m) => !removedMatchIds.has(m.id)));
    setNotifications((prev) => prev.filter((n) => !n.matchId || !removedMatchIds.has(n.matchId)));
    setClaims((prev) => prev.filter((c) => c.lostItemId !== itemId && c.foundItemId !== itemId));
    if (activeChatMatchId && removedMatchIds.has(activeChatMatchId)) {
      setActiveChatMatchId(null);
    }
    showToast(`Deleted "${target.title}" successfully.`);
  };

  const handleSendMessage = (e) => {
    e.preventDefault();
    if (!chatInput.trim() || !activeChatMatchId || !currentUser) return;
    const match = matches.find((m) => m.id === activeChatMatchId);
    const lostItem = items.find((i) => i.id === match?.lostItemId);
    const roleTag =
      lostItem?.reporterId === currentUser.id
        ? `Owner (${currentUser.role})`
        : `Finder (${currentUser.role})`;

    const nextMessages = [
      ...messages,
      {
        id: `msg-${Date.now()}`,
        matchId: activeChatMatchId,
        senderId: currentUser.id,
        senderLabel: roleTag,
        body: chatInput.trim(),
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ];
    setMessages(nextMessages);
    pushSyncToBackend({ messages: nextMessages });
    setChatInput("");
  };

  const handleSubmitClaim = (e) => {
    e.preventDefault();
    if (!claimTargetMatch || !ownershipProofInput.trim() || !currentUser) return;

    const newClaim = {
      id: `claim-${Date.now()}`,
      organizationId: activeOrgId,
      matchId: claimTargetMatch.id,
      lostItemId: claimTargetMatch.lostItemId,
      foundItemId: claimTargetMatch.foundItemId,
      claimantId: currentUser.id,
      claimantName: currentUser.fullName,
      proof: ownershipProofInput.trim(),
      status: "Pending Verification",
      createdAt: new Date().toLocaleDateString(),
    };

    const nextClaims = [newClaim, ...claims];
    const nextItems = items.map((it) =>
      it.id === claimTargetMatch.lostItemId || it.id === claimTargetMatch.foundItemId
        ? { ...it, status: "Claim Requested" }
        : it
    );
    setClaims(nextClaims);
    setItems(nextItems);
    pushSyncToBackend({ claims: nextClaims, items: nextItems });
    setOwnershipProofInput("");
    setClaimTargetMatch(null);
    showToast("Ownership proof submitted! Finder & Admin notified.");
  };

  const handleMarkReturned = (itemId) => {
    const target = items.find((i) => i.id === itemId);
    const nextItems = items.map((it) => (it.id === itemId ? { ...it, status: "Returned" } : it));
    setItems(nextItems);
    pushSyncToBackend({ items: nextItems });
    showToast("Item marked as Returned!");
    if (target) setFeedbackTargetItem(target);
  };

  if (!currentUser) {
    return (
      <AuthGatewayScreen
        users={users}
        organizations={organizations}
        backendConnected={backendConnected}
        onRegister={handleRegister}
        onLogin={handleLogin}
        onQuickSwitch={(userId) => {
          setCurrentUserId(userId);
          setActivePage("home");
        }}
      />
    );
  }

  const navLinks = [
    { id: "home", label: "Home" },
    { id: "report-lost", label: "Report Lost" },
    { id: "report-found", label: "Report Found" },
    { id: "matches", label: "AI Matches", badge: orgMatches.length },
    { id: "browse", label: "Browse Items" },
    { id: "dashboard", label: "Dashboard", badge: unreadNotifCount },
    { id: "profile", label: "Profile" },
    ...(currentUser.role === "Admin" ? [{ id: "admin", label: "Admin" }] : []),
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-xl border border-slate-700 flex items-center gap-3">
          <Sparkles className="w-5 h-5 text-indigo-400 shrink-0" />
          <p className="text-sm font-medium">{toast.msg}</p>
        </div>
      )}

      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <button
            onClick={() => setActivePage("home")}
            className="flex items-center gap-2.5 text-left group shrink-0"
          >
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs group-hover:bg-indigo-700 transition">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-lg tracking-tight text-slate-900 block leading-none">
                FindIt <span className="text-indigo-600">AI</span>
              </span>
              <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1">
                {backendConnected ? (
                  <span className="text-emerald-600 font-semibold">● Server Sync Active</span>
                ) : (
                  <span>Smart Community & Campus Recovery</span>
                )}
              </span>
            </div>
          </button>

          <div className="hidden lg:flex items-center gap-1.5 bg-slate-100 px-2.5 py-1.5 rounded-xl border border-slate-200">
            <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
            <select
              aria-label="Switch Active Community or Organization"
              value={activeOrgId || ""}
              onChange={(e) => handleSwitchSpace(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer max-w-[190px] truncate"
            >
              {userJoinedOrgs.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.type})
                </option>
              ))}
            </select>
            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 rounded-md shrink-0">
              Verified Space
            </span>
            <button
              onClick={() => setAddSpaceModalOpen(true)}
              title="Join or Create Another Apartment, University, or Office Space"
              className="ml-1 px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold flex items-center gap-0.5 shrink-0"
            >
              <Plus className="w-3 h-3" />
              Add Space
            </button>
          </div>

          <nav className="hidden md:flex items-center gap-1">
            {navLinks.map((link) => (
              <button
                key={link.id}
                onClick={() => setActivePage(link.id)}
                className={`px-2.5 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 ${
                  activePage === link.id
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {link.label}
                {link.badge > 0 && (
                  <span className="px-1.5 py-0.2 text-[10px] font-bold rounded-full bg-indigo-600 text-white">
                    {link.badge}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-2">
            <button
              onClick={() => setNotifDrawerOpen(!notifDrawerOpen)}
              className="relative p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadNotifCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setCurrentUserId(null)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-rose-50 hover:border-rose-200 text-xs font-semibold text-slate-700 group"
              title="Sign Out / Switch Account"
            >
              <span className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold">
                {currentUser.fullName[0]}
              </span>
              <span className="max-w-[95px] truncate">{currentUser.fullName}</span>
              <LogOut className="w-3.5 h-3.5 text-slate-400 group-hover:text-rose-600" />
            </button>
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <button
              onClick={() => setNotifDrawerOpen(!notifDrawerOpen)}
              className="relative p-2 rounded-xl border border-slate-200 text-slate-700"
            >
              <Bell className="w-5 h-5" />
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadNotifCount}
                </span>
              )}
            </button>
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 rounded-xl text-slate-600 hover:bg-slate-100"
              aria-label="Toggle Menu"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-3">
            <div className="flex items-center gap-2 bg-slate-100 p-2 rounded-xl">
              <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
              <select
                value={activeOrgId || ""}
                onChange={(e) => handleSwitchSpace(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-800 flex-1 outline-none"
              >
                {userJoinedOrgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.type})
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  setAddSpaceModalOpen(true);
                  setMobileMenuOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold"
              >
                + Space
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {navLinks.map((link) => (
                <button
                  key={link.id}
                  onClick={() => {
                    setActivePage(link.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-3 py-2.5 rounded-xl text-xs font-semibold text-left flex items-center justify-between ${
                    activePage === link.id ? "bg-indigo-600 text-white" : "bg-slate-50 text-slate-700"
                  }`}
                >
                  <span>{link.label}</span>
                  {link.badge > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-white/20">
                      {link.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <button
              onClick={() => setCurrentUserId(null)}
              className="w-full py-2.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <LogOut className="w-4 h-4" />
              Sign Out ({currentUser.fullName})
            </button>
          </div>
        )}
      </header>

      {notifDrawerOpen && (
        <div className="fixed right-4 top-18 z-50 w-80 sm:w-96 bg-white rounded-2xl shadow-2xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-indigo-600" />
              Notifications ({userNotifications.length})
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  const nextNotifs = notifications.map((n) =>
                    n.userId === currentUser.id ? { ...n, isRead: true } : n
                  );
                  setNotifications(nextNotifs);
                  pushSyncToBackend({ notifications: nextNotifs });
                }}
                className="text-[11px] font-semibold text-indigo-600 hover:underline"
              >
                Mark all read
              </button>
              <button
                onClick={() => setNotifDrawerOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {userNotifications.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No notifications yet. You will be alerted immediately when a matching or found item is reported!
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-2">
              {userNotifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => {
                    const nextNotifs = notifications.map((item) =>
                      item.id === n.id ? { ...item, isRead: true } : item
                    );
                    setNotifications(nextNotifs);
                    pushSyncToBackend({ notifications: nextNotifs });
                    setNotifDrawerOpen(false);
                    if (n.matchId) setActivePage("matches");
                  }}
                  className={`p-3 rounded-xl border text-xs cursor-pointer transition ${
                    n.isRead ? "bg-slate-50 border-slate-200" : "bg-indigo-50 border-indigo-200"
                  }`}
                >
                  <div className="font-bold text-slate-900">{n.title}</div>
                  <p className="text-slate-600 mt-0.5">{n.message}</p>
                  <span className="text-[10px] text-slate-400 mt-1 block">{n.time}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <main className="flex-1">
        {activePage === "home" && (
          <HomePage
            currentOrg={currentOrg}
            items={orgItems}
            matches={orgMatches}
            organizationsCount={organizations.length}
            backendConnected={backendConnected}
            onNavigate={setActivePage}
            onOpenAddSpace={() => setAddSpaceModalOpen(true)}
          />
        )}

        {activePage === "report-lost" && (
          <ReportLostPage
            currentOrg={currentOrg}
            isSubmitting={isSubmittingReport}
            onSubmit={handleCreateReport}
          />
        )}

        {activePage === "report-found" && (
          <ReportFoundPage
            currentOrg={currentOrg}
            isSubmitting={isSubmittingReport}
            onSubmit={handleCreateReport}
          />
        )}

        {activePage === "matches" && (
          <MatchesPage
            matches={orgMatches}
            items={orgItems}
            currentUser={currentUser}
            onOpenChat={(matchId) => setActiveChatMatchId(matchId)}
            onOpenClaim={(matchObj) => setClaimTargetMatch(matchObj)}
          />
        )}

        {activePage === "browse" && (
          <BrowseItemsPage
            items={orgItems}
            currentOrg={currentOrg}
            currentUser={currentUser}
            onDeleteItem={handleDeleteItem}
            onFlagSuspicious={(itemId) => {
              const nextItems = items.map((it) =>
                it.id === itemId ? { ...it, isFlagged: true } : it
              );
              setItems(nextItems);
              pushSyncToBackend({ items: nextItems });
              showToast("Listing flagged for organization admin review.", "warning");
            }}
          />
        )}

        {activePage === "dashboard" && (
          <UserDashboardPage
            currentUser={currentUser}
            currentOrg={currentOrg}
            items={orgItems}
            matches={orgMatches}
            notifications={userNotifications}
            onMarkAllRead={() => {
              const nextNotifs = notifications.map((n) =>
                n.userId === currentUser.id ? { ...n, isRead: true } : n
              );
              setNotifications(nextNotifs);
              pushSyncToBackend({ notifications: nextNotifs });
            }}
            onMarkReturned={handleMarkReturned}
            onCloseItem={(itemId) => {
              const nextItems = items.map((it) =>
                it.id === itemId ? { ...it, status: "Closed" } : it
              );
              setItems(nextItems);
              pushSyncToBackend({ items: nextItems });
              showToast("Report closed.");
            }}
            onDeleteItem={handleDeleteItem}
            onToggleNotifPref={(itemId) => {
              const nextItems = items.map((it) =>
                it.id === itemId
                  ? {
                      ...it,
                      notificationPref:
                        it.notificationPref === "all_found" ? "matches_only" : "all_found",
                    }
                  : it
              );
              setItems(nextItems);
              pushSyncToBackend({ items: nextItems });
              showToast("Notification preference updated.");
            }}
            onNavigate={setActivePage}
          />
        )}

        {activePage === "profile" && (
          <ProfilePage
            currentUser={currentUser}
            currentOrg={currentOrg}
            userJoinedOrgs={userJoinedOrgs}
            onSwitchSpace={handleSwitchSpace}
            onOpenAddSpace={() => setAddSpaceModalOpen(true)}
            onUpdateProfile={(updated) => {
              const nextUsers = users.map((u) => (u.id === updated.id ? updated : u));
              setUsers(nextUsers);
              pushSyncToBackend({ users: nextUsers });
              showToast("Profile updated successfully.");
            }}
          />
        )}

        {activePage === "admin" && (
          <AdminDashboardPage
            currentOrg={currentOrg}
            items={items.filter((i) => i.organizationId === activeOrgId)}
            claims={claims.filter((c) => c.organizationId === activeOrgId)}
            users={users.filter((u) => (u.organizationIds || []).includes(activeOrgId))}
            onApproveClaim={(claimId) => {
              const target = claims.find((c) => c.id === claimId);
              const nextClaims = claims.map((c) =>
                c.id === claimId ? { ...c, status: "Approved" } : c
              );
              let nextItems = items;
              if (target) {
                nextItems = items.map((it) =>
                  it.id === target.lostItemId || it.id === target.foundItemId
                    ? { ...it, status: "Returned" }
                    : it
                );
              }
              setClaims(nextClaims);
              setItems(nextItems);
              pushSyncToBackend({ claims: nextClaims, items: nextItems });
              showToast("Claim approved & items marked Returned!");
            }}
            onDeleteReport={handleDeleteItem}
            onArchiveReport={(itemId) => {
              const nextItems = items.map((it) =>
                it.id === itemId ? { ...it, status: "Archived" } : it
              );
              setItems(nextItems);
              pushSyncToBackend({ items: nextItems });
              showToast("Report archived.");
            }}
          />
        )}
      </main>

      {addSpaceModalOpen && (
        <AddSpaceModal
          organizations={organizations}
          onClose={() => setAddSpaceModalOpen(false)}
          onJoin={handleJoinAnotherSpace}
        />
      )}

      {activeChatMatchId && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-end">
          <div className="w-full max-w-md bg-white h-full shadow-2xl flex flex-col">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-indigo-600 text-white">
              <div>
                <h3 className="font-bold text-sm flex items-center gap-2">
                  <Lock className="w-4 h-4" />
                  Privacy-Protected Handover Chat
                </h3>
                <p className="text-[11px] text-indigo-100">
                  Phone numbers & personal emails remain hidden until handover.
                </p>
              </div>
              <button
                onClick={() => setActiveChatMatchId(null)}
                className="p-1.5 rounded-lg hover:bg-indigo-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
              {messages.filter((m) => m.matchId === activeChatMatchId).length === 0 && (
                <p className="text-xs text-slate-400 text-center py-8">
                  Start a secure message to coordinate pickup at security desk or lobby.
                </p>
              )}
              {messages
                .filter((m) => m.matchId === activeChatMatchId)
                .map((m) => {
                  const isMe = m.senderId === currentUser.id;
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                    >
                      <span className="text-[10px] font-semibold text-slate-400 mb-1">
                        {m.senderLabel} • {m.timestamp}
                      </span>
                      <div
                        className={`px-3.5 py-2.5 rounded-2xl text-xs max-w-[82%] ${
                          isMe
                            ? "bg-indigo-600 text-white rounded-br-sm"
                            : "bg-white border border-slate-200 text-slate-800 rounded-bl-sm"
                        }`}
                      >
                        {m.body}
                      </div>
                    </div>
                  );
                })}
            </div>

            <form
              onSubmit={handleSendMessage}
              className="p-3 border-t border-slate-200 bg-white flex gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Write a message to coordinate safe handover..."
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1 text-xs font-semibold"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </div>
        </div>
      )}

      {claimTargetMatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitClaim}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200"
          >
            <div className="flex items-center gap-2 text-indigo-600">
              <ShieldCheck className="w-6 h-6" />
              <h3 className="text-lg font-bold text-slate-900">Verify Proof of Ownership</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Describe a specific identifying detail only the true owner would know (e.g., contents
              inside, serial suffix, unique scratch, or sticker) before handover.
            </p>
            <textarea
              required
              rows={3}
              value={ownershipProofInput}
              onChange={(e) => setOwnershipProofInput(e.target.value)}
              placeholder="Enter ownership verification details..."
              className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClaimTargetMatch(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700"
              >
                Submit Verification
              </button>
            </div>
          </form>
        </div>
      )}

      {feedbackTargetItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900">Handover Completed!</h3>
            <p className="text-xs text-slate-500">
              Rate your recovery experience for <strong>{feedbackTargetItem.title}</strong>:
            </p>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => setFeedbackRating(num)}
                  className={`p-2 rounded-xl border ${
                    feedbackRating >= num
                      ? "bg-amber-50 border-amber-300 text-amber-500"
                      : "border-slate-200 text-slate-300"
                  }`}
                >
                  <Star className="w-5 h-5 fill-current" />
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value)}
              placeholder="Optional note thanking the finder or security desk..."
              className="w-full rounded-xl border border-slate-300 p-3 text-xs"
            />
            <div className="flex justify-end">
              <button
                onClick={() => {
                  setFeedbackTargetItem(null);
                  setFeedbackText("");
                  showToast("Thank you for your feedback!");
                }}
                className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
              >
                Submit Feedback
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="bg-white border-t border-slate-200 py-6 px-4 text-center text-xs text-slate-500">
        FindIt AI • Smart Cross-Modal Lost & Found Platform for Residential Apartments, Universities,
        Schools & Offices
      </footer>
    </div>
  );
}

// ============================================================================
// MANDATORY SIGN-IN / REGISTRATION GATEWAY SCREEN
// ============================================================================

function AuthGatewayScreen({
  users,
  organizations,
  backendConnected,
  onRegister,
  onLogin,
  onQuickSwitch,
}) {
  const [tab, setTab] = useState("register");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState("Resident");
  const [department, setDepartment] = useState("");
  const [orgType, setOrgType] = useState(ORG_TYPES[0]);
  const [customOrgType, setCustomOrgType] = useState("");
  const [orgName, setOrgName] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (tab === "register") {
      if (!orgName.trim()) {
        setError("Please enter your Apartment, University, Office, or Community name.");
        return;
      }
      const err = await onRegister({
        fullName,
        email,
        password,
        phone,
        role,
        department,
        orgName,
        orgType,
        customOrgType,
      });
      if (err) setError(err);
    } else {
      const err = await onLogin({ email, password });
      if (err) setError(err);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-indigo-50/40 to-slate-100 flex items-center justify-center p-4">
      <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 bg-white rounded-3xl shadow-xl border border-slate-200 overflow-hidden">
        <div className="lg:col-span-5 bg-indigo-950 text-white p-8 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-white" />
              </div>
              <div>
                <div className="font-bold text-xl leading-none">
                  FindIt <span className="text-indigo-400">AI</span>
                </div>
                <div className="text-[11px] text-indigo-300 mt-0.5">
                  Smart Community & Campus Recovery
                </div>
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 text-[11px] text-indigo-200">
              <Server className="w-3.5 h-3.5 text-emerald-400" />
              {backendConnected
                ? "Connected to Express + Gemini Vision Server"
                : "Connecting to Server (or running local mode)..."}
            </div>

            <h1 className="text-2xl font-extrabold leading-snug pt-1">
              One Smart Lost & Found Hub for Your Apartment, Campus, or Office.
            </h1>
            <p className="text-xs text-indigo-200 leading-relaxed">
              Sign in or create your community space in seconds. Anyone who enters the same
              community or university name automatically joins that shared Lost & Found space—and
              you can switch between multiple spaces anytime.
            </p>
          </div>

          {users.length > 0 && (
            <div className="space-y-2 border-t border-white/15 pt-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300 block">
                Saved Accounts (1-Click Sign In)
              </span>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {users.map((u) => {
                  const org = organizations.find((o) => o.id === u.activeOrganizationId);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => onQuickSwitch(u.id)}
                      className="w-full text-left p-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 transition"
                    >
                      <div className="text-xs font-bold">{u.fullName}</div>
                      <div className="text-[11px] text-indigo-200">
                        {u.role} • {org?.name || "Verified Space"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="text-[11px] text-indigo-300">
            Privacy-first • Phone & email never exposed publicly
          </div>
        </div>

        <div className="lg:col-span-7 p-6 sm:p-10">
          <div className="flex gap-2 p-1 bg-slate-100 rounded-xl mb-6">
            <button
              type="button"
              onClick={() => {
                setTab("register");
                setError("");
              }}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold transition ${
                tab === "register" ? "bg-white text-indigo-600 shadow-xs" : "text-slate-600"
              }`}
            >
              Create Account & Join Space
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("login");
                setError("");
              }}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold transition ${
                tab === "login" ? "bg-white text-indigo-600 shadow-xs" : "text-slate-600"
              }`}
            >
              Sign In
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {tab === "register" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Full Name *
                    </label>
                    <input
                      required
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g., Rahul Verma"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Your Role *
                    </label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    >
                      {["Resident", "Student", "Faculty", "Staff", "Admin", "Other"].map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-100 space-y-3">
                  <div className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-indigo-600" />
                    Select or Create Your Community / Organization Space
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Space Type *
                    </label>
                    <select
                      value={orgType}
                      onChange={(e) => setOrgType(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm"
                    >
                      {ORG_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  {orgType === "Other (Custom Type)" && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Enter Custom Space Type *
                      </label>
                      <input
                        required
                        type="text"
                        value={customOrgType}
                        onChange={(e) => setCustomOrgType(e.target.value)}
                        placeholder="e.g., Sports Club, Co-working Hub, Hostel"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Apartment / University / Office Name *
                    </label>
                    <input
                      required
                      list="existing-orgs-list"
                      type="text"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      placeholder="Type any name (e.g., Palm Meadows Apartments or your University)"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm"
                    />
                    <datalist id="existing-orgs-list">
                      {organizations.map((o) => (
                        <option key={o.id} value={o.name} />
                      ))}
                    </datalist>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Anyone entering the same name joins the exact same shared Lost & Found space.
                    </p>
                  </div>
                </div>
              </>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email Address *
                </label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password *
                </label>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>
            </div>

            {tab === "register" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Block / Flat No. / Department (Optional)
                  </label>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g., Tower B - 402 or CSE Dept"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone Number (Optional, Kept Private)
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 90000 00000"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-sm transition"
            >
              {tab === "register" ? "Save Space & Enter Platform" : "Sign In to Platform"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// ADD / JOIN ANOTHER ORGANIZATION SPACE MODAL
// ============================================================================

function AddSpaceModal({ organizations, onClose, onJoin }) {
  const [orgType, setOrgType] = useState(ORG_TYPES[0]);
  const [customOrgType, setCustomOrgType] = useState("");
  const [orgName, setOrgName] = useState("");

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!orgName.trim()) return;
    onJoin({ orgName, orgType, customOrgType });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-indigo-600" />
            Join or Create Another Space
          </h3>
          <button type="button" onClick={onClose}>
            <X className="w-5 h-5 text-slate-400" />
          </button>
        </div>
        <p className="text-xs text-slate-500">
          Belong to both an Apartment Community and a University or Office? Add another space to
          switch between them anytime on the same account.
        </p>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Space Type *</label>
          <select
            value={orgType}
            onChange={(e) => setOrgType(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
          >
            {ORG_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        {orgType === "Other (Custom Type)" && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Custom Space Type *
            </label>
            <input
              required
              type="text"
              value={customOrgType}
              onChange={(e) => setCustomOrgType(e.target.value)}
              placeholder="e.g., Gated Villa Society, Gym, Club"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Community / University / Office Name *
          </label>
          <input
            required
            list="modal-orgs-list"
            type="text"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            placeholder="Type name to join or create..."
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
          />
          <datalist id="modal-orgs-list">
            {organizations.map((o) => (
              <option key={o.id} value={o.name} />
            ))}
          </datalist>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
          >
            Save & Switch Space
          </button>
        </div>
      </form>
    </div>
  );
}

// ============================================================================
// 1. HOME PAGE
// ============================================================================

function HomePage({
  currentOrg,
  items,
  matches,
  organizationsCount,
  backendConnected,
  onNavigate,
  onOpenAddSpace,
}) {
  const returnedCount = items.filter((i) => i.status === "Returned").length;

  return (
    <div className="space-y-16 pb-16">
      <section className="bg-gradient-to-b from-indigo-50/80 via-white to-slate-50 pt-12 pb-10 px-4">
        <div className="max-w-5xl mx-auto text-center space-y-6">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-indigo-100 text-indigo-700 text-xs font-bold">
              <Sparkles className="w-3.5 h-3.5" />
              {backendConnected
                ? "Gemini Vision AI + Express Server Connected"
                : "Cross-Modal AI Matching • No Photo or Location Required"}
            </span>
            {currentOrg && (
              <button
                onClick={onOpenAddSpace}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold hover:bg-emerald-200 transition"
              >
                <Building2 className="w-3.5 h-3.5" />
                {currentOrg.name} ({currentOrg.type}) • + Switch / Add Space
              </button>
            )}
          </div>

          <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight">
            Lost Something in Your Community? <br className="hidden sm:inline" />
            <span className="text-indigo-600">AI Connects Descriptions to Photos.</span>
          </h1>
          <p className="max-w-2xl mx-auto text-sm sm:text-base text-slate-600 leading-relaxed">
            Built for residential apartments, universities, schools, and offices. Describe an item
            in plain words—like <em>"a purple pen with a Superman picture printed on it"</em>—and
            our AI automatically matches it against photos uploaded by finders, even when location
            is unknown.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
            <button
              onClick={() => onNavigate("report-lost")}
              className="px-6 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md shadow-indigo-200 flex items-center gap-2 transition"
            >
              <Search className="w-4 h-4" />
              Report Lost Item
            </button>
            <button
              onClick={() => onNavigate("report-found")}
              className="px-6 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md shadow-emerald-200 flex items-center gap-2 transition"
            >
              <Upload className="w-4 h-4" />
              Report Found Item
            </button>
            <button
              onClick={() => onNavigate("matches")}
              className="px-5 py-3.5 rounded-2xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-semibold text-sm flex items-center gap-2 transition"
            >
              View AI Matches ({matches.length})
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="max-w-5xl mx-auto grid grid-cols-2 md:grid-cols-4 gap-4 mt-12">
          {[
            { label: "Active Reports in Space", value: items.length, accent: "text-indigo-600" },
            { label: "AI Matches Found", value: matches.length, accent: "text-amber-600" },
            { label: "Successfully Returned", value: returnedCount, accent: "text-emerald-600" },
            { label: "Active Spaces", value: organizationsCount, accent: "text-slate-800" },
          ].map((stat, idx) => (
            <div
              key={idx}
              className="bg-white rounded-2xl border border-slate-200 p-5 text-center shadow-xs"
            >
              <div className={`text-2xl sm:text-3xl font-extrabold ${stat.accent}`}>{stat.value}</div>
              <div className="text-xs font-medium text-slate-500 mt-1">{stat.label}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-4 space-y-8">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-slate-900">How FindIt AI Works</h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Supports Image-to-Image, Text-to-Image, Image-to-Description, and
            Description-to-Description matching
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              step: "01",
              title: "Report with Photo or Words",
              desc: "Lost something without a photo or exact location? Just describe its color, print, brand, or text. Finders snap a quick photo.",
              icon: FileText,
            },
            {
              step: "02",
              title: "AI Extracts & Matches Traits",
              desc: "Our AI compares colors, graphics, category, visual similarity, and text—never rejecting a match just because location is unknown.",
              icon: Sparkles,
            },
            {
              step: "03",
              title: "Verify & Recover Privately",
              desc: "Review side-by-side confidence scores, chat safely without exposing phone numbers, and verify ownership before handover.",
              icon: ShieldCheck,
            },
          ].map((card) => (
            <div
              key={card.step}
              className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="p-2.5 rounded-xl bg-indigo-50 text-indigo-600">
                  <card.icon className="w-5 h-5" />
                </span>
                <span className="text-xs font-extrabold text-slate-300">STEP {card.step}</span>
              </div>
              <h3 className="font-bold text-base text-slate-900">{card.title}</h3>
              <p className="text-xs text-slate-600 leading-relaxed">{card.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// 2. REPORT LOST ITEM PAGE
// ============================================================================

function ReportLostPage({ currentOrg, isSubmitting, onSubmit }) {
  const [reportMode, setReportMode] = useState("description");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Stationery");
  const [customCategory, setCustomCategory] = useState("");
  const [color, setColor] = useState("");
  const [brand, setBrand] = useState("");
  const [designFeatures, setDesignFeatures] = useState("");
  const [visibleText, setVisibleText] = useState("");
  const [description, setDescription] = useState("");
  const [locationCampus, setLocationCampus] = useState("");
  const [locationDetail, setLocationDetail] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [notificationPref, setNotificationPref] = useState("matches_only");
  const [isValuableEmergency, setIsValuableEmergency] = useState(false);
  const [imageUrls, setImageUrls] = useState([]);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageFile(file);
    if (compressed) setImageUrls([compressed]);
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    const resolvedCat = category === "Other" ? customCategory.trim() || "Other" : category;
    onSubmit({
      reportType: "lost",
      reportMode: imageUrls.length > 0 ? (description ? "both" : "image") : "description",
      title: title.trim(),
      category: resolvedCat,
      color: color.trim(),
      brand: brand.trim(),
      designFeatures: designFeatures.trim(),
      visibleText: visibleText.trim(),
      description: description.trim(),
      locationCampus: locationCampus.trim() || "Unknown",
      locationDetail: locationDetail.trim(),
      storageLocation: "",
      eventDate,
      imageUrls,
      isValuableEmergency,
      notificationPref,
      aiTags: [resolvedCat, color, brand, designFeatures].filter(Boolean),
    });
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-6">
        <div>
          <span className="text-xs font-bold text-indigo-600 uppercase tracking-wider">
            {currentOrg?.name}
          </span>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Report a Lost Item</h1>
          <p className="text-xs text-slate-500 mt-1">
            Upload a photo (Option A) or describe the item in words (Option B). Location is
            completely optional.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 p-1.5 bg-slate-100 rounded-xl">
          <button
            type="button"
            onClick={() => setReportMode("image")}
            className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition ${
              reportMode === "image" ? "bg-white text-indigo-600 shadow-xs" : "text-slate-600"
            }`}
          >
            <Upload className="w-4 h-4" />
            Option A: Upload an Image
          </button>
          <button
            type="button"
            onClick={() => setReportMode("description")}
            className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition ${
              reportMode === "description" ? "bg-white text-indigo-600 shadow-xs" : "text-slate-600"
            }`}
          >
            <FileText className="w-4 h-4" />
            Option B: Describe the Item
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="space-y-5">
          {reportMode === "image" && (
            <div className="border-2 border-dashed border-slate-300 rounded-2xl p-5 text-center space-y-3">
              <input
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                id="lost-img-input"
                className="hidden"
              />
              <label htmlFor="lost-img-input" className="cursor-pointer block">
                {imageUrls[0] ? (
                  <div className="space-y-2">
                    <img
                      src={imageUrls[0]}
                      alt="Uploaded preview"
                      className="max-h-48 mx-auto rounded-xl"
                    />
                    <span className="text-xs text-indigo-600 font-semibold block">
                      Click to change photo
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 py-3">
                    <Upload className="w-7 h-7 text-indigo-600 mx-auto" />
                    <p className="text-xs font-semibold text-slate-700">
                      Click to upload a photo of your lost item
                    </p>
                    <p className="text-[11px] text-slate-400">
                      AI compares visual colors & patterns against found reports
                    </p>
                  </div>
                )}
              </label>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Item Name *</label>
              <input
                required
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Pen, House Keys, Wireless Mouse"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {category === "Other" && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Custom Category *
              </label>
              <input
                required
                type="text"
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="Enter custom category name"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Primary Color
              </label>
              <input
                type="text"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder="e.g., Purple, Matte Black, Silver"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Brand / Model (Optional)
              </label>
              <input
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g., Logitech, Reynolds, Samsung"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Design, Patterns or Printed Graphics
              </label>
              <input
                type="text"
                value={designFeatures}
                onChange={(e) => setDesignFeatures(e.target.value)}
                placeholder="e.g., Superman picture printed on it, floral case"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Visible Text / Name / Label
              </label>
              <input
                type="text"
                value={visibleText}
                onChange={(e) => setVisibleText(e.target.value)}
                placeholder="Any printed text, initials, or sticker text"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Additional Identifying Details
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe shape, scratches, keychain, cover, or any unique marks..."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-indigo-600" />
              Last Known Location & Approximate Time (Completely Optional — type any spot or leave
              blank)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={locationCampus}
                onChange={(e) => setLocationCampus(e.target.value)}
                placeholder="e.g., Tower B Lobby, Library, Parking (or leave blank)"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={locationDetail}
                onChange={(e) => setLocationDetail(e.target.value)}
                placeholder="Floor / Room / Near Gate (Optional)"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <input
                type="datetime-local"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-100 space-y-2.5">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-indigo-600" />
              How would you like to receive notifications?
            </div>
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="radio"
                name="lostNotif"
                checked={notificationPref === "matches_only"}
                onChange={() => setNotificationPref("matches_only")}
                className="mt-0.5"
              />
              <span>
                <strong>Option 2: Notify me only about matching items</strong> — Alert me when AI
                identifies a potentially matching found report.
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="radio"
                name="lostNotif"
                checked={notificationPref === "all_found"}
                onChange={() => setNotificationPref("all_found")}
                className="mt-0.5"
              />
              <span>
                <strong>Option 1: Notify me about all found items</strong> — Alert me whenever any
                new found item is reported in {currentOrg?.name}.
              </span>
            </label>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isValuableEmergency}
              onChange={(e) => setIsValuableEmergency(e.target.checked)}
            />
            <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Valuable / Sensitive item (ID card, wallet, phone, laptop) — flag for priority admin
              attention
            </span>
          </label>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold text-sm shadow-sm transition"
          >
            {isSubmitting ? "Analyzing & Saving Report..." : "Submit Lost Report & Run AI Match"}
          </button>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// 3. REPORT FOUND ITEM PAGE
// ============================================================================

function ReportFoundPage({ currentOrg, isSubmitting, onSubmit }) {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Stationery");
  const [customCategory, setCustomCategory] = useState("");
  const [color, setColor] = useState("");
  const [brand, setBrand] = useState("");
  const [designFeatures, setDesignFeatures] = useState("");
  const [visibleText, setVisibleText] = useState("");
  const [description, setDescription] = useState("");
  const [locationCampus, setLocationCampus] = useState("");
  const [locationDetail, setLocationDetail] = useState("");
  const [storageLocation, setStorageLocation] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [imageUrls, setImageUrls] = useState([]);
  const [aiScanning, setAiScanning] = useState(false);

  const handleMultiFile = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setAiScanning(true);
    Promise.all(files.map((file) => compressImageFile(file))).then((urls) => {
      setImageUrls(urls.filter(Boolean));
      setTimeout(() => setAiScanning(false), 250);
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const resolvedCat = category === "Other" ? customCategory.trim() || "Other" : category;
    onSubmit({
      reportType: "found",
      reportMode: imageUrls.length > 0 ? "image" : "description",
      title: title.trim(),
      category: resolvedCat,
      color: color.trim(),
      brand: brand.trim(),
      designFeatures: designFeatures.trim(),
      visibleText: visibleText.trim(),
      description: description.trim(),
      locationCampus: locationCampus.trim() || "Unknown",
      locationDetail: locationDetail.trim(),
      storageLocation: storageLocation.trim() || "Held safely by finder",
      eventDate,
      imageUrls,
      isValuableEmergency: [
        "ID Cards",
        "Wallets and Purses",
        "Mobile Phones",
        "Laptops and Electronics",
      ].includes(resolvedCat),
      notificationPref: "matches_only",
      aiTags: [resolvedCat, color, brand, designFeatures, visibleText].filter(Boolean),
    });
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-6">
        <div>
          <span className="text-xs font-bold text-emerald-600 uppercase tracking-wider">
            {currentOrg?.name}
          </span>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Report a Found Item</h1>
          <p className="text-xs text-slate-500 mt-1">
            Upload one or multiple photos of the found item. AI automatically compares it against
            all lost reports and notifies matching owners immediately.
          </p>
        </div>

        <div className="border-2 border-dashed border-emerald-300 bg-emerald-50/30 rounded-2xl p-6 text-center">
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={handleMultiFile}
            id="found-img-input"
            className="hidden"
          />
          <label htmlFor="found-img-input" className="cursor-pointer block space-y-3">
            {imageUrls.length > 0 ? (
              <div className="flex flex-wrap justify-center gap-3">
                {imageUrls.map((src, i) => (
                  <img
                    key={i}
                    src={src}
                    alt={`Found upload ${i + 1}`}
                    className="h-36 rounded-xl border border-slate-200 bg-white object-contain"
                  />
                ))}
              </div>
            ) : (
              <div className="py-3 space-y-1.5">
                <Upload className="w-8 h-8 text-emerald-600 mx-auto" />
                <p className="text-xs font-bold text-slate-700">
                  Click to upload photo(s) of the found item
                </p>
                <p className="text-[11px] text-slate-400">
                  Supports PNG, JPG, WEBP • Multiple angles allowed
                </p>
              </div>
            )}
            <div className="text-xs font-semibold text-emerald-700">
              {aiScanning
                ? "Analyzing visual colors & patterns..."
                : imageUrls.length > 0
                ? "Click to replace or add more photos"
                : ""}
            </div>
          </label>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Item Name *</label>
              <input
                required
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Purple Ballpoint Pen, Wireless Mouse"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {category === "Other" && (
            <input
              required
              type="text"
              value={customCategory}
              onChange={(e) => setCustomCategory(e.target.value)}
              placeholder="Enter custom category name"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Color *</label>
              <input
                required
                type="text"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder="e.g., Purple, Black"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Brand</label>
              <input
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Visible Text
              </label>
              <input
                type="text"
                value={visibleText}
                onChange={(e) => setVisibleText(e.target.value)}
                placeholder="Any printed text"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Design, Graphics & Unique Characteristics
            </label>
            <input
              type="text"
              value={designFeatures}
              onChange={(e) => setDesignFeatures(e.target.value)}
              placeholder="e.g., Superman picture printed on the side, yellow sticker"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Additional Notes
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Condition or extra identifying characteristics..."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Where Found (Optional)
              </label>
              <input
                type="text"
                value={locationCampus}
                onChange={(e) => setLocationCampus(e.target.value)}
                placeholder="e.g., Clubhouse, Library, Block A"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Date & Time Found
              </label>
              <input
                type="datetime-local"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Safely Stored / Handed Over At *
              </label>
              <input
                required
                type="text"
                value={storageLocation}
                onChange={(e) => setStorageLocation(e.target.value)}
                placeholder="e.g., Main Gate Security / Front Desk"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-sm shadow-sm transition"
          >
            {isSubmitting
              ? "Running Gemini Vision AI & Saving..."
              : "Submit Found Item & Notify Matching Owners"}
          </button>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// 4. AI MATCHES PAGE
// ============================================================================

function MatchesPage({ matches, items, currentUser, onOpenChat, onOpenClaim }) {
  const tierStyles = {
    "High Match": "bg-emerald-100 text-emerald-800 border-emerald-200",
    "Possible Match": "bg-amber-100 text-amber-800 border-amber-200",
    "Low Match": "bg-slate-100 text-slate-700 border-slate-200",
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Sparkles className="w-6 h-6 text-indigo-600" />
          AI Smart Matches
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-1">
          Side-by-side comparison across uploaded photos, colors, printed graphics, text, and
          descriptions. Review matches before claiming.
        </p>
      </div>

      {matches.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-700">
            No AI matches detected yet in this space.
          </p>
          <p className="text-xs text-slate-500">
            Report a Lost item and a Found item with matching category, color, or description to see
            AI pairing in action.
          </p>
        </div>
      ) : (
        matches.map((m) => {
          const lost = items.find((i) => i.id === m.lostItemId);
          const found = items.find((i) => i.id === m.foundItemId);
          if (!lost || !found) return null;

          const isOwner = currentUser?.id === lost.reporterId;

          return (
            <div
              key={m.id}
              className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-extrabold border ${
                      tierStyles[m.confidenceTier] || tierStyles["Possible Match"]
                    }`}
                  >
                    {m.confidenceTier} • {m.confidenceScore}%
                  </span>
                  <span className="text-xs text-slate-500">
                    Category: <strong>{found.category}</strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => onOpenChat(m.id)}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5"
                  >
                    <MessageSquare className="w-4 h-4 text-indigo-600" />
                    {isOwner ? "Contact Finder" : "Contact Owner"}
                  </button>
                  <button
                    onClick={() => onOpenClaim(m)}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-xs font-bold text-white flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Verify & Claim Item
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="p-4 rounded-2xl bg-rose-50/40 border border-rose-100 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-rose-600">
                      Lost Item Report
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">{lost.status}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{lost.title}</h3>
                  {lost.imageUrls?.[0] ? (
                    <img
                      src={lost.imageUrls[0]}
                      alt={lost.title}
                      className="h-44 w-full object-contain rounded-xl bg-white border border-rose-100"
                    />
                  ) : (
                    <div className="h-44 rounded-xl bg-white border border-dashed border-rose-200 flex flex-col items-center justify-center p-4 text-center">
                      <FileText className="w-6 h-6 text-rose-400 mb-1" />
                      <span className="text-xs font-semibold text-slate-700">
                        Reported via Text Description
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Matched without requiring a lost-item photo
                      </span>
                    </div>
                  )}
                  <div className="text-xs text-slate-700 space-y-1">
                    <p>
                      <strong>Color:</strong> {lost.color || "Not specified"} •{" "}
                      <strong>Brand:</strong> {lost.brand || "—"}
                    </p>
                    <p>
                      <strong>Design / Graphics:</strong> {lost.designFeatures || "—"}
                    </p>
                    <p className="text-slate-600">{lost.description}</p>
                    <p className="text-slate-500 flex items-center gap-1 pt-1">
                      <MapPin className="w-3.5 h-3.5" />
                      Last seen: {lost.locationCampus || "Unknown"}
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-emerald-50/40 border border-emerald-100 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      Found Item Report
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">{found.status}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{found.title}</h3>
                  {found.imageUrls?.[0] ? (
                    <img
                      src={found.imageUrls[0]}
                      alt={found.title}
                      className="h-44 w-full object-contain rounded-xl bg-white border border-emerald-100"
                    />
                  ) : (
                    <div className="h-44 rounded-xl bg-white border border-dashed border-emerald-200 flex flex-col items-center justify-center p-4 text-center">
                      <FileText className="w-6 h-6 text-emerald-500 mb-1" />
                      <span className="text-xs font-semibold text-slate-700">
                        Found Item Details
                      </span>
                    </div>
                  )}
                  <div className="text-xs text-slate-700 space-y-1">
                    <p>
                      <strong>Color:</strong> {found.color || "—"} • <strong>Brand:</strong>{" "}
                      {found.brand || "—"}
                    </p>
                    <p>
                      <strong>Design / Graphics:</strong> {found.designFeatures || "—"}
                    </p>
                    <p className="text-slate-600">{found.description}</p>
                    <p className="text-slate-600 flex items-center gap-1 pt-1">
                      <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                      Found at: <strong>{found.locationCampus || "Unknown"}</strong> • Stored:{" "}
                      <strong>{found.storageLocation}</strong>
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-bold text-slate-600">Why AI matched these:</span>
                {m.reasons.map((r, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-medium"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {r}
                  </span>
                ))}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

// ============================================================================
// 5. BROWSE ITEMS PAGE
// ============================================================================

function BrowseItemsPage({ items, currentOrg, currentUser, onDeleteItem, onFlagSuspicious }) {
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [locationQuery, setLocationQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");

  const filtered = useMemo(() => {
    return items.filter((it) => {
      if (typeFilter !== "all" && it.reportType !== typeFilter) return false;
      if (categoryFilter !== "All" && it.category !== categoryFilter) return false;
      if (locationQuery.trim()) {
        const loc = `${it.locationCampus || ""} ${it.locationDetail || ""}`.toLowerCase();
        if (!loc.includes(locationQuery.trim().toLowerCase())) return false;
      }
      if (statusFilter !== "All" && it.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const blob =
          `${it.title} ${it.color} ${it.brand} ${it.designFeatures} ${it.description}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [items, typeFilter, categoryFilter, locationQuery, statusFilter, searchQuery]);

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Browse Reports</h1>
          <p className="text-xs text-slate-500">
            Search and filter lost & found items in <strong>{currentOrg?.name}</strong>
          </p>
        </div>
        <div className="flex gap-1.5 bg-slate-200/70 p-1 rounded-xl">
          {[
            { id: "all", label: "All" },
            { id: "found", label: "Found Items" },
            { id: "lost", label: "Lost Items" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setTypeFilter(tab.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                typeFilter === tab.id ? "bg-white text-indigo-600 shadow-xs" : "text-slate-600"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search keyword, color, graphic..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
        >
          <option value="All">All Categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={locationQuery}
          onChange={(e) => setLocationQuery(e.target.value)}
          placeholder="Filter by location..."
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
        />

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
        >
          <option value="All">All Statuses</option>
          {["Lost", "Found", "Possible Match", "Claim Requested", "Returned", "Closed"].map(
            (st) => (
              <option key={st} value={st}>
                {st}
              </option>
            )
          )}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500">
          No reports found matching your filters in {currentOrg?.name}.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((item) => {
            const canDelete =
              currentUser && (item.reporterId === currentUser.id || currentUser.role === "Admin");
            return (
              <div
                key={item.id}
                className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs flex flex-col"
              >
                {item.imageUrls?.[0] ? (
                  <img
                    src={item.imageUrls[0]}
                    alt={item.title}
                    className="h-44 w-full object-contain bg-slate-100"
                  />
                ) : (
                  <div className="h-44 bg-slate-100 flex flex-col items-center justify-center p-4 text-center">
                    <FileText className="w-7 h-7 text-slate-400 mb-1" />
                    <span className="text-xs font-semibold text-slate-600">Text-Only Report</span>
                  </div>
                )}

                <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                          item.reportType === "found"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-rose-100 text-rose-700"
                        }`}
                      >
                        {item.reportType}
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                        {item.status}
                      </span>
                    </div>
                    <h3 className="font-bold text-sm text-slate-900">{item.title}</h3>
                    <p className="text-xs text-slate-500">
                      {item.category} • {item.color || "Color unspecified"}
                    </p>
                    <p className="text-xs text-slate-600 line-clamp-2">{item.description}</p>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                    <span className="flex items-center gap-1 truncate">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      {item.locationCampus || "Unknown"}
                    </span>
                    <div className="flex items-center gap-2.5">
                      {canDelete && (
                        <button
                          onClick={() => onDeleteItem(item.id)}
                          className="text-rose-600 hover:text-rose-800 font-semibold flex items-center gap-1"
                          title="Delete Your Report"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                      <button
                        onClick={() => onFlagSuspicious(item.id)}
                        className="text-slate-400 hover:text-rose-600 flex items-center gap-1"
                        title="Report Suspicious Listing"
                      >
                        <Flag className="w-3.5 h-3.5" />
                        Flag
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 6. USER DASHBOARD PAGE
// ============================================================================

function UserDashboardPage({
  currentUser,
  currentOrg,
  items,
  matches,
  notifications,
  onMarkAllRead,
  onMarkReturned,
  onCloseItem,
  onDeleteItem,
  onToggleNotifPref,
  onNavigate,
}) {
  const myItems = items.filter((i) => i.reporterId === currentUser.id);
  const myLost = myItems.filter((i) => i.reportType === "lost");
  const myFound = myItems.filter((i) => i.reportType === "found");

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Welcome back, {currentUser.fullName}
          </h1>
          <p className="text-xs text-slate-500">
            {currentUser.role} • {currentOrg?.name}{" "}
            {currentUser.department ? `• ${currentUser.department}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => onNavigate("report-lost")}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
          >
            + Report Lost
          </button>
          <button
            onClick={() => onNavigate("report-found")}
            className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
          >
            + Report Found
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200">
          <div className="text-xs text-slate-500">My Lost Reports</div>
          <div className="text-2xl font-extrabold text-rose-600 mt-1">{myLost.length}</div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200">
          <div className="text-xs text-slate-500">My Found Reports</div>
          <div className="text-2xl font-extrabold text-emerald-600 mt-1">{myFound.length}</div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200">
          <div className="text-xs text-slate-500">AI Matches in Space</div>
          <div className="text-2xl font-extrabold text-indigo-600 mt-1">{matches.length}</div>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200">
          <div className="text-xs text-slate-500">My Notifications</div>
          <div className="text-2xl font-extrabold text-amber-600 mt-1">{notifications.length}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-bold text-base text-slate-900">My Lost & Found Reports</h2>
          {myItems.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              You haven't submitted any reports in {currentOrg?.name} yet.
            </p>
          ) : (
            <div className="space-y-3">
              {myItems.map((it) => (
                <div
                  key={it.id}
                  className="p-4 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                          it.reportType === "lost"
                            ? "bg-rose-100 text-rose-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {it.reportType}
                      </span>
                      <span className="text-xs font-bold text-slate-900">{it.title}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold">
                        {it.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {it.category} • Location: {it.locationCampus || "Unknown"}
                      {it.reportType === "lost" &&
                        ` • Alerts: ${
                          it.notificationPref === "all_found"
                            ? "All found items"
                            : "Matching items only"
                        }`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {it.reportType === "lost" && (
                      <button
                        onClick={() => onToggleNotifPref(it.id)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Switch Alert
                      </button>
                    )}
                    {it.status !== "Returned" && (
                      <button
                        onClick={() => onMarkReturned(it.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-[11px] font-bold hover:bg-emerald-100"
                      >
                        Mark Returned
                      </button>
                    )}
                    {it.status !== "Closed" && (
                      <button
                        onClick={() => onCloseItem(it.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold hover:bg-slate-200"
                      >
                        Close
                      </button>
                    )}
                    <button
                      onClick={() => onDeleteItem(it.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-[11px] font-bold hover:bg-rose-100 flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base text-slate-900 flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-indigo-600" />
              Notifications
            </h2>
            <button
              onClick={onMarkAllRead}
              className="text-[11px] font-semibold text-indigo-600 hover:underline"
            >
              Mark all read
            </button>
          </div>
          {notifications.length === 0 ? (
            <p className="text-xs text-slate-500">No notifications yet.</p>
          ) : (
            <div className="space-y-2.5">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className={`p-3 rounded-xl border text-xs ${
                    n.isRead ? "bg-slate-50 border-slate-200" : "bg-indigo-50/70 border-indigo-200"
                  }`}
                >
                  <div className="font-bold text-slate-900">{n.title}</div>
                  <p className="text-slate-600 mt-0.5 leading-relaxed">{n.message}</p>
                  <span className="text-[10px] text-slate-400 mt-1 block">{n.time}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 7. PROFILE PAGE
// ============================================================================

function ProfilePage({
  currentUser,
  currentOrg,
  userJoinedOrgs,
  onSwitchSpace,
  onOpenAddSpace,
  onUpdateProfile,
}) {
  const [fullName, setFullName] = useState(currentUser.fullName || "");
  const [phone, setPhone] = useState(currentUser.phone || "");
  const [department, setDepartment] = useState(currentUser.department || "");

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white font-bold text-lg flex items-center justify-center">
              {currentUser.fullName[0]}
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">{currentUser.fullName}</h1>
              <p className="text-xs text-slate-500">{currentUser.email}</p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold">
            {currentUser.role}
          </span>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">
              My Joined Spaces ({userJoinedOrgs.length})
            </span>
            <button
              type="button"
              onClick={onOpenAddSpace}
              className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-xs font-bold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Join / Add Space
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {userJoinedOrgs.map((org) => (
              <button
                key={org.id}
                type="button"
                onClick={() => onSwitchSpace(org.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                  org.id === currentOrg?.id
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                }`}
              >
                {org.name} ({org.type})
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onUpdateProfile({ ...currentUser, fullName, phone, department });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Phone Number (Private — never shown publicly)
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Block / Flat No. / Department
            </label>
            <input
              type="text"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
          >
            Save Profile Changes
          </button>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// 8. ADMIN DASHBOARD PAGE
// ============================================================================

function AdminDashboardPage({
  currentOrg,
  items,
  claims,
  users,
  onApproveClaim,
  onDeleteReport,
  onArchiveReport,
}) {
  const totalLost = items.filter((i) => i.reportType === "lost").length;
  const totalFound = items.filter((i) => i.reportType === "found").length;
  const returned = items.filter((i) => i.status === "Returned").length;
  const flaggedOrDup = items.filter((i) => i.isFlagged || i.duplicateOf);

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 space-y-6">
      <div>
        <span className="text-xs font-bold text-indigo-600 uppercase">
          {currentOrg?.name} Administration
        </span>
        <h1 className="text-2xl font-bold text-slate-900">Space Admin Dashboard</h1>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[
          { label: "Total Lost", val: totalLost, color: "text-rose-600" },
          { label: "Total Found", val: totalFound, color: "text-emerald-600" },
          { label: "Returned", val: returned, color: "text-indigo-600" },
          {
            label: "Pending Claims",
            val: claims.filter((c) => c.status === "Pending Verification").length,
            color: "text-amber-600",
          },
          { label: "Flagged / Duplicates", val: flaggedOrDup.length, color: "text-slate-900" },
        ].map((m, idx) => (
          <div key={idx} className="bg-white rounded-2xl border border-slate-200 p-4">
            <div className="text-xs text-slate-500">{m.label}</div>
            <div className={`text-2xl font-extrabold mt-1 ${m.color}`}>{m.val}</div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <h2 className="font-bold text-base text-slate-900">Ownership Verification Claims</h2>
        {claims.length === 0 ? (
          <p className="text-xs text-slate-500">
            No pending ownership verification claims right now.
          </p>
        ) : (
          claims.map((c) => (
            <div
              key={c.id}
              className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <div className="text-xs font-bold text-slate-900">
                  Claimant: {c.claimantName} ({c.status})
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  <strong>Proof submitted:</strong> "{c.proof}"
                </p>
              </div>
              {c.status === "Pending Verification" && (
                <button
                  onClick={() => onApproveClaim(c.id)}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                >
                  Approve Handover
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <h2 className="font-bold text-base text-slate-900">
          Report Moderation, Duplicate Detection & Archiving ({items.length})
        </h2>
        <div className="space-y-2.5">
          {items.map((it) => (
            <div
              key={it.id}
              className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900">{it.title}</span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 font-semibold">
                    {it.status}
                  </span>
                  {it.duplicateOf && (
                    <span className="text-[10px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                      AI Duplicate Alert
                    </span>
                  )}
                  {it.isFlagged && (
                    <span className="text-[10px] px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-bold">
                      Flagged
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  {it.category} • {it.locationCampus || "Unknown"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => onArchiveReport(it.id)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                >
                  <Archive className="w-3.5 h-3.5" />
                  Archive
                </button>
                <button
                  onClick={() => onDeleteReport(it.id)}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-[11px] font-bold hover:bg-rose-100 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <h2 className="font-bold text-base text-slate-900">
          Members in This Space ({users.length})
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {users.map((u) => (
            <div
              key={u.id}
              className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs"
            >
              <div className="font-bold text-slate-900">{u.fullName}</div>
              <div className="text-slate-500">
                {u.role} {u.department ? `• ${u.department}` : ""}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}