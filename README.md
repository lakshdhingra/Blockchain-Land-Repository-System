# DeedChain — NFT Property Registry with Automated Dispute Flagging

> *"The blockchain doesn't just record what happened — it prevents what should not."*

Polygon-based smart contract system for India's land registry crisis.
Built for the **Polygon On-Chain Skills** hackathon track.

---

## Project Structure

```
deedchain/
├── contracts/
│   ├── PropertyRegistry.sol      ← Core ERC-721 NFT contract
│   ├── InheritanceManager.sol    ← Inheritance clause + ERC-1155 fractional tokens
│   └── ClauseManagers.sol        ← JointSaleManager + PartitionManager
├── scripts/
│   ├── deploy.js                 ← Deploy all contracts + wire roles
│   └── seedData.js               ← Create mock properties + seed anomalies
├── engine/
│   ├── rule_engine.py            ← Python rule engine (monitors events, submits flags)
│   └── server.js                 ← Express API (serves data to frontend)
├── abi/                          ← Generated after compile (used by rule engine + frontend)
├── hardhat.config.js
├── .env.example
└── README.md
```

---

## How to Run

### Prerequisites
```bash
node >= 18
python >= 3.9
npm
pip
```

### Step 1 — Install dependencies
```bash
npm install
pip install web3 asyncio
```

### Step 2 — Start local Hardhat node
```bash
npx hardhat node
# Keeps running — open a new terminal for next steps
# You'll see 20 test accounts with 10000 ETH each
```

### Step 3 — Compile contracts
```bash
npx hardhat compile
# Generates artifacts/ and abi/ folders
```

### Step 4 — Deploy contracts
```bash
npx hardhat run scripts/deploy.js --network localhost
# Output: deployment.json with all contract addresses
# Output: abi/ folder with contract ABIs
```

### Step 5 — Seed demo data
```bash
npx hardhat run scripts/seedData.js --network localhost
# Creates 10 properties
# Seeds 3 anomalies for rule engine demo
# Creates 1 active succession event
```

### Step 6 — Start rule engine
```bash
# Copy addresses from deployment.json to .env first
cp .env.example .env
# Fill in contract addresses from deployment.json

python3 engine/rule_engine.py
# Connects to node, polls for events every 3 seconds
# Flags anomalies it detects in real time
```

### Step 7 — Start API server
```bash
node engine/server.js
# Runs at http://localhost:3001
```

### Step 8 — Deploy to Polygon Mumbai (optional)
```bash
# Add PRIVATE_KEY and MUMBAI_RPC_URL to .env
npx hardhat run scripts/deploy.js --network mumbai
```

---

## Mechanism Explanations

### PropertyRegistry.sol — The Core

Every property is an ERC-721 NFT. The token ID is the property's unique
on-chain identifier. All metadata (survey number, area, boundary CID,
deed CID) is stored on-chain in a Property struct.

**The freeze mechanism** — the most important piece:

```solidity
function _update(address to, uint256 tokenId, address auth) internal override {
    if (disputeFlags[tokenId].active) {
        revert("Property frozen: resolve dispute flag first");
    }
    require(properties[tokenId].status == Status.ACTIVE, "Not transferable");
    return super._update(to, tokenId, auth);
}
```

This overrides ERC-721's internal transfer function. EVERY transfer — whether
called directly, via a marketplace, or via another contract — passes through
this check. There is no bypass. A frozen property cannot move.

**Roles:**
- `REGISTRAR_ROLE` — can mint, burn, clear flags, open notice windows
- `RULE_ENGINE_ROLE` — can flag properties (assigned to rule engine wallet)
- `DEFAULT_ADMIN_ROLE` — can grant/revoke roles

---

### InheritanceManager.sol — Clause 1

Handles succession when an owner dies.

**Workflow:**
1. `initiateSuccession(propertyId, deathCertCID)` — sets status SUCCESSION_PENDING
2. Opens 90-day notice window on PropertyRegistry
3. `confirmHeirs(propertyId, heirs[], shares[])` — shares in basis points (10000 = 100%)
4. `completeInheritance(propertyId)` — burns original NFT, mints ERC-1155 fractional tokens

**ERC-1155 fractional tokens:**
- tokenId in ERC-1155 = same as original property NFT tokenId (easy lookup)
- value = share in basis points (e.g. 3334 = 33.34%)
- All co-owners must consent via `consentToJointSale()` before any sale

**Key validation:**
```
shares[0] + shares[1] + ... + shares[n] == 10000  (must be exactly 100%)
```

---

### JointSaleManager.sol — Clause 2

Handles sale of co-owned property.

**Workflow:**
1. `proposeSale(propertyId, buyer, saleValue, marketValue, coOwners[], deedCID)`
2. System checks: saleValue vs marketValue (F003 undervalue check)
3. 90-day notice window opens
4. Each co-owner calls `giveConsent(propertyId)`
   - Timestamp recorded — coercion detection if < 5 min after proposal
5. `executeSale(propertyId, metadataURI)` — after all consents + window closed

**Coercion detection:**
```solidity
if (block.timestamp - p.proposedAt <= COERCION_THRESHOLD) {
    emit CoercionFlagTriggered(propertyId, msg.sender);
}
```
Rule engine picks up this event and submits a flag.

**Undervalue detection:**
```solidity
if (saleValue * 10000 < marketValue * UNDERVALUE_BPS) {
    emit UndervalueFlagTriggered(propertyId, saleValue, marketValue);
}
```
Threshold: 60% (UNDERVALUE_BPS = 6000).

---

### PartitionManager.sol — Clause 3

Handles physical division of a property into multiple parcels.

**Workflow:**
1. `proposePartition(propertyId, newOwners[], newAreas[], newBoundaryCIDs[])`
2. Area validation: sum(newAreas) must equal original ± 2%
3. All co-owners call `approvePartition(propertyId)`
4. Licensed surveyor calls `confirmSurvey(propertyId, surveyorCID)`
5. 60-day notice window opens (shorter — affects neighbours, not heirs)
6. `executePartition(propertyId, childMetadataURIs[])` — burns original, mints child NFTs

**Division tree:**
Each child NFT stores `parentTokenId = original NFT`. The API's
`/division-tree/:tokenId` endpoint recursively builds the full tree.

**Area fraud check:**
```solidity
uint256 tolerance = (prop.areaSqft * AREA_TOLERANCE_BPS) / 10000;
bool areaValid = (sumAreas >= prop.areaSqft - tolerance) &&
                 (sumAreas <= prop.areaSqft + tolerance);
if (!areaValid) {
    emit AreaFraudFlagged(propertyId, prop.areaSqft, sumAreas);
}
```

---

### Rule Engine (rule_engine.py) — The Automated Watchdog

Polls the blockchain every 3 seconds for new events. For each event,
runs the applicable flag conditions. If triggered, calls `flagProperty()`
on the contract via the engine's wallet.

**Flag conditions:**
| Code | Trigger | Action |
|------|---------|--------|
| F001 | Transfer with empty deed CID | Flag + freeze |
| F002 | Consent < 5 min after proposal | Flag for human review |
| F003 | Sale < 60% market value | Flag + freeze |
| F004 | New heir wallet has 0 transactions | Flag for KYC re-check |
| F005 | Partition areas don't sum to original ± 2% | Flag + freeze |
| F006 | Any co-owner gets 0 area in partition | Flag + freeze |
| F008 | Succession within 30 days of loan | Flag as benami risk |

All flags are logged to SQLite (`engine/flags.db`) for the dashboard.

---

### API Server (server.js) — Frontend Bridge

REST API that reads contract state and the flags database.

**Endpoints:**
```
GET /api/health                    → Node connection + contract addresses
GET /api/properties                → All properties with status + flags
GET /api/properties/:tokenId       → Single property detail + flag history
GET /api/flags                     → All flags (filter: ?status=ACTIVE)
GET /api/flags/stats               → Flag counts by code
GET /api/division-tree/:tokenId    → Full parent-child tree
GET /api/succession/:propertyId    → Succession event details
GET /api/sale/:propertyId          → Joint sale proposal details
GET /api/partition/:propertyId     → Partition proposal details
GET /api/events                    → Recent on-chain events log
```

---

## Demo Flow (Hackathon Presentation)

### Live 4-step demo:

**Step 1 — Show a clean property**
```bash
curl http://localhost:3001/api/properties/1
# Shows: status: ACTIVE, frozen: false, full history
```

**Step 2 — Show the seeded anomalies**
```bash
curl http://localhost:3001/api/flags
# Shows 3 flags: F001, F003, F005 from seed data
```

**Step 3 — Trigger a live flag**
```bash
# In Hardhat console:
npx hardhat console --network localhost
> const reg = await ethers.getContractAt("PropertyRegistry", "REGISTRY_ADDRESS")
> await reg.mintProperty(signer.address, "LIVE-001", 1000, "ipfs://boundary", "", "ipfs://meta", 0, "sale")
# Empty deed CID — rule engine detects within 3 seconds and flags it
```

**Step 4 — Show the freeze**
```bash
curl http://localhost:3001/api/properties/LIVE_TOKEN_ID
# frozen: true, onChainFlag: { reason: "F001: Ownership transfer without deed" }
# Try to transfer — contract reverts: "Property frozen"
```

---

## Deploying to Polygon Mumbai

1. Get MATIC from Mumbai faucet: https://faucet.polygon.technology
2. Get Alchemy/Infura RPC: https://dashboard.alchemy.com
3. Add to `.env`:
   ```
   MUMBAI_RPC_URL=https://polygon-mumbai.g.alchemy.com/v2/YOUR_KEY
   PRIVATE_KEY=your_wallet_private_key
   ```
4. Deploy:
   ```bash
   npx hardhat run scripts/deploy.js --network mumbai
   ```
5. Verify on Polygonscan (optional):
   ```bash
   npx hardhat verify --network mumbai CONTRACT_ADDRESS
   ```

---

## Key Design Decisions

**Why ERC-721 for properties?**
Each property is unique and non-fungible. ERC-721 gives us built-in ownership
transfer, URI storage, and a clean tokenId for on-chain reference.

**Why ERC-1155 for inheritance?**
Inheritance creates fractional co-ownership — multiple people own percentages
of the same underlying property. ERC-1155 lets us mint fractional tokens with
the same tokenId as the original property, making lookup trivial.

**Why override _update() instead of transferFrom()?**
`transferFrom()` and `safeTransferFrom()` are the public transfer functions,
but `_update()` is the internal function ALL of them call. Overriding here means
there is no bypass — no matter how a transfer is attempted, the freeze check runs.

**Why permissioned roles instead of pure decentralisation?**
Land is a State List subject in India. The government must be the authoritative
source. Permissioned roles (REGISTRAR_ROLE, RULE_ENGINE_ROLE) let us model this
reality while still making the rules transparent and auditable on-chain.

**Why Python for the rule engine?**
Web3.py has better async event polling support for real-time monitoring than
ethers.js. The rule engine runs as a long-lived background service, not a
one-shot script.
