/**
 * DeedChain Backend API
 * Serves property data, flag status, and contract interactions
 * to the React frontend dashboard.
 *
 * Wallet-signed land buy/sell flows use engine/landRegistry.js from the Vite app
 * (see frontend/src/services/landService.js), not this read-only API.
 *
 * Run: node engine/server.js
 * Base URL: http://localhost:3001
 */

const express  = require("express");
const cors     = require("cors");
const sqlite3  = require("sqlite3").verbose();
const { ethers } = require("ethers");
const fs       = require("fs");
require("dotenv").config();

const app  = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// ── Web3 Setup ─────────────────────────────────────────────────
const provider  = new ethers.JsonRpcProvider(process.env.RPC_URL || "http://127.0.0.1:8545");
const deployment = JSON.parse(fs.readFileSync("./deployment.json"));

const registryABI   = JSON.parse(fs.readFileSync("./abi/PropertyRegistry.json"));
const inheritABI    = JSON.parse(fs.readFileSync("./abi/InheritanceManager.json"));
const jointSaleABI  = JSON.parse(fs.readFileSync("./abi/JointSaleManager.json"));
const partitionABI  = JSON.parse(fs.readFileSync("./abi/PartitionManager.json"));

const registry  = new ethers.Contract(deployment.contracts.PropertyRegistry,   registryABI,   provider);
const inherit   = new ethers.Contract(deployment.contracts.InheritanceManager,  inheritABI,    provider);
const jointSale = new ethers.Contract(deployment.contracts.JointSaleManager,    jointSaleABI,  provider);
const partition = new ethers.Contract(deployment.contracts.PartitionManager,    partitionABI,  provider);

// ── DB Helper ──────────────────────────────────────────────────
const DB_PATH = process.env.DB_PATH || "./engine/flags.db";

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(DB_PATH);
    db.all(sql, params, (err, rows) => {
      db.close();
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

// ── STATUS MAP ─────────────────────────────────────────────────
const STATUS_MAP = {
  0: "ACTIVE",
  1: "SUCCESSION_PENDING",
  2: "NOTICE_PENDING",
  3: "JOINT_SALE_PROPOSED",
  4: "PARTITION_PROPOSED",
  5: "FROZEN",
  6: "BURNED"
};

// ══════════════════════════════════════════════════════════════
// ROUTES
// ══════════════════════════════════════════════════════════════

/**
 * GET /api/health
 * Health check — confirms node connection and contract addresses.
 */
app.get("/api/health", async (req, res) => {
  try {
    const block = await provider.getBlockNumber();
    res.json({
      status: "ok",
      chainId: (await provider.getNetwork()).chainId.toString(),
      latestBlock: block,
      contracts: deployment.contracts
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/properties
 * Returns all minted properties with their status and flag info.
 */
app.get("/api/properties", async (req, res) => {
  try {
    const total = await registry.totalSupply();
    const properties = [];

    for (let i = 1; i <= Number(total); i++) {
      try {
        const owner = await registry.ownerOf(i);
        const prop  = await registry.getProperty(i);
        const flag  = await registry.getDisputeFlag(i);
        const nw    = await registry.getNoticeWindow(i);

        properties.push({
          tokenId:        i,
          owner,
          surveyNumber:   prop.surveyNumber,
          areaSqft:       Number(prop.areaSqft),
          boundaryCID:    prop.boundaryCID,
          deedCID:        prop.deedCID,
          parentTokenId:  Number(prop.parentTokenId),
          childTokenIds:  prop.childTokenIds.map(Number),
          status:         STATUS_MAP[Number(prop.status)] || "UNKNOWN",
          acquisitionType: prop.acquisitionType,
          registeredAt:   Number(prop.registeredAt),
          frozen:         flag.active,
          flag: flag.active ? {
            reason:      flag.reason,
            timestamp:   Number(flag.timestamp),
            flaggedBy:   flag.flaggedBy,
            evidenceCID: flag.evidenceCID
          } : null,
          noticeWindow: nw.openedAt > 0 ? {
            openedAt:       Number(nw.openedAt),
            duration:       Number(nw.duration),
            expiresAt:      Number(nw.openedAt) + Number(nw.duration),
            objectionCount: Number(nw.objectionCount),
            closed:         nw.closed
          } : null
        });
      } catch (e) {
        // Token may be burned — skip
      }
    }

    res.json({ total: properties.length, properties });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/properties/:tokenId
 * Returns detailed info for a single property.
 */
app.get("/api/properties/:tokenId", async (req, res) => {
  const tokenId = parseInt(req.params.tokenId);
  try {
    const owner = await registry.ownerOf(tokenId);
    const prop  = await registry.getProperty(tokenId);
    const flag  = await registry.getDisputeFlag(tokenId);
    const nw    = await registry.getNoticeWindow(tokenId);

    // Get DB flags for this token
    const dbFlags = await dbAll(
      "SELECT * FROM flags WHERE token_id = ? ORDER BY timestamp DESC",
      [tokenId]
    );

    res.json({
      tokenId,
      owner,
      surveyNumber:   prop.surveyNumber,
      areaSqft:       Number(prop.areaSqft),
      boundaryCID:    prop.boundaryCID,
      deedCID:        prop.deedCID,
      parentTokenId:  Number(prop.parentTokenId),
      childTokenIds:  prop.childTokenIds.map(Number),
      status:         STATUS_MAP[Number(prop.status)],
      acquisitionType: prop.acquisitionType,
      registeredAt:   Number(prop.registeredAt),
      frozen:         flag.active,
      onChainFlag: flag.active ? {
        reason:      flag.reason,
        timestamp:   Number(flag.timestamp),
        evidenceCID: flag.evidenceCID
      } : null,
      noticeWindow: nw.openedAt > 0 ? {
        openedAt:       Number(nw.openedAt),
        duration:       Number(nw.duration),
        expiresAt:      Number(nw.openedAt) + Number(nw.duration),
        objectionCount: Number(nw.objectionCount),
        closed:         nw.closed
      } : null,
      flagHistory: dbFlags
    });
  } catch (e) {
    res.status(404).json({ error: `Token #${tokenId} not found or burned` });
  }
});

/**
 * GET /api/flags
 * Returns all active dispute flags from the DB.
 */
app.get("/api/flags", async (req, res) => {
  try {
    const status = req.query.status || "ACTIVE";
    const flags  = await dbAll(
      "SELECT * FROM flags WHERE status = ? ORDER BY timestamp DESC",
      [status]
    );
    res.json({ total: flags.length, flags });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/flags/stats
 * Returns flag statistics for the dashboard.
 */
app.get("/api/flags/stats", async (req, res) => {
  try {
    const total   = await dbAll("SELECT COUNT(*) as count FROM flags");
    const active  = await dbAll("SELECT COUNT(*) as count FROM flags WHERE status='ACTIVE'");
    const byCode  = await dbAll("SELECT flag_code, COUNT(*) as count FROM flags GROUP BY flag_code");
    res.json({
      total:  total[0].count,
      active: active[0].count,
      byCode
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/division-tree/:tokenId
 * Returns the full division tree for a property (parent + all descendants).
 */
app.get("/api/division-tree/:tokenId", async (req, res) => {
  const tokenId = parseInt(req.params.tokenId);

  async function buildTree(id) {
    try {
      const prop  = await registry.getProperty(id);
      const flag  = await registry.getDisputeFlag(id);
      let owner = "";
      try { owner = await registry.ownerOf(id); } catch {}

      const node = {
        tokenId:      id,
        surveyNumber: prop.surveyNumber,
        areaSqft:     Number(prop.areaSqft),
        status:       STATUS_MAP[Number(prop.status)],
        acquisitionType: prop.acquisitionType,
        owner,
        frozen: flag.active,
        children: []
      };

      const childIds = prop.childTokenIds.map(Number);
      for (const childId of childIds) {
        if (childId > 0) {
          node.children.push(await buildTree(childId));
        }
      }
      return node;
    } catch {
      return { tokenId: id, status: "BURNED_OR_NOT_FOUND", children: [] };
    }
  }

  try {
    const tree = await buildTree(tokenId);
    res.json(tree);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/succession/:propertyId
 * Returns succession event details.
 */
app.get("/api/succession/:propertyId", async (req, res) => {
  const propertyId = parseInt(req.params.propertyId);
  try {
    const result = await inherit.getSuccession(propertyId);
    res.json({
      deathCertCID:  result[0],
      initiatedAt:   Number(result[1]),
      completed:     result[2],
      heirs:         result[3],
      shares:        result[4].map(Number)
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/sale/:propertyId
 * Returns joint sale proposal details.
 */
app.get("/api/sale/:propertyId", async (req, res) => {
  const propertyId = parseInt(req.params.propertyId);
  try {
    const result = await jointSale.getProposal(propertyId);
    res.json({
      buyer:        result[0],
      saleValue:    result[1].toString(),
      marketValue:  result[2].toString(),
      proposedAt:   Number(result[3]),
      active:       result[4],
      completed:    result[5],
      consentCount: Number(result[6])
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/partition/:propertyId
 * Returns partition proposal details.
 */
app.get("/api/partition/:propertyId", async (req, res) => {
  const propertyId = parseInt(req.params.propertyId);
  try {
    const result = await partition.getProposal(propertyId);
    res.json({
      proposer:            result[0],
      proposedAt:          Number(result[1]),
      surveyorConfirmed:   result[2],
      completed:           result[3],
      newOwners:           result[4],
      newAreas:            result[5].map(Number)
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/events
 * Returns recent on-chain events from the DB.
 */
app.get("/api/events", async (req, res) => {
  try {
    const limit  = parseInt(req.query.limit)  || 50;
    const events = await dbAll(
      "SELECT * FROM events ORDER BY timestamp DESC LIMIT ?",
      [limit]
    );
    res.json({ total: events.length, events });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Start Server ───────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\nDeedChain API running at http://localhost:${PORT}`);
  console.log(`Health:     GET /api/health`);
  console.log(`Properties: GET /api/properties`);
  console.log(`Flags:      GET /api/flags`);
  console.log(`Tree:       GET /api/division-tree/:tokenId`);
});

module.exports = app;
