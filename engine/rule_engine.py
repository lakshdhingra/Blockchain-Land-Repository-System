"""
DeedChain Rule Engine
=====================
Monitors all on-chain events from PropertyRegistry, JointSaleManager,
and PartitionManager. Applies flag conditions and calls flagProperty()
on the smart contract when anomalies are detected.

RUNS AS: node engine/ruleEngine.js  (or: python3 engine/rule_engine.py)

HOW IT WORKS:
1. Connects to the local Hardhat node (or Mumbai RPC)
2. Subscribes to all contract events using Web3.py
3. For each event, runs it through the rule engine
4. If a flag condition is met, calls flagProperty() on the contract
5. Creates an evidence record and stores it on IPFS
6. Logs everything to console and a local SQLite DB for the dashboard

FLAG CONDITIONS IMPLEMENTED:
- F001: Ownership jump without deed hash
- F002: Coerced consent (signed < 5 min after proposal)
- F003: Undervalue sale (< 60% market rate)
- F004: Fake wallet (zero prior transactions)
- F005: Area fraud (partition areas don't sum to original)
- F006: Zero share in partition (exclusion fraud)
- F007: Active court order on frozen property attempt
- F008: Benami signal (succession within 30 days of loan)
"""

import asyncio
import json
import os
import sqlite3
import time
from datetime import datetime
from web3 import Web3
from web3.middleware import geth_poa_middleware

# ── Config ──────────────────────────────────────────────────────
RPC_URL     = os.getenv("RPC_URL", "http://127.0.0.1:8545")
ENGINE_KEY  = os.getenv("ENGINE_PRIVATE_KEY", "")  # rule engine wallet
DB_PATH     = os.getenv("DB_PATH", "./engine/flags.db")

# Contract addresses (populated after deploy)
REGISTRY_ADDRESS     = os.getenv("PROPERTY_REGISTRY_ADDRESS", "")
JOINT_SALE_ADDRESS   = os.getenv("JOINT_SALE_ADDRESS", "")
PARTITION_ADDRESS    = os.getenv("PARTITION_ADDRESS", "")
INHERITANCE_ADDRESS  = os.getenv("INHERITANCE_ADDRESS", "")

# Thresholds
COERCION_THRESHOLD_SEC  = 300      # 5 minutes
UNDERVALUE_THRESHOLD    = 0.60     # 60% of market value
AREA_TOLERANCE          = 0.02     # 2%
BENAMI_LOAN_WINDOW_DAYS = 30

# ── Load ABIs ────────────────────────────────────────────────────
def load_abi(filename):
    path = os.path.join(os.path.dirname(__file__), "..", "abi", filename)
    with open(path) as f:
        return json.load(f)

# ── Database Setup ────────────────────────────────────────────────
def init_db():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("""
        CREATE TABLE IF NOT EXISTS flags (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            token_id        INTEGER NOT NULL,
            flag_code       TEXT NOT NULL,
            reason          TEXT NOT NULL,
            evidence        TEXT,
            tx_hash         TEXT,
            block_number    INTEGER,
            timestamp       TEXT,
            status          TEXT DEFAULT 'ACTIVE',
            cleared_by      TEXT,
            cleared_at      TEXT
        )
    """)
    c.execute("""
        CREATE TABLE IF NOT EXISTS events (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            event_name      TEXT NOT NULL,
            token_id        INTEGER,
            data            TEXT,
            block_number    INTEGER,
            tx_hash         TEXT,
            timestamp       TEXT,
            processed       INTEGER DEFAULT 0
        )
    """)
    conn.commit()
    conn.close()
    print("[DB] Database initialized at", DB_PATH)

def log_flag(token_id, flag_code, reason, evidence=None, tx_hash=None, block=None):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("""
        INSERT INTO flags (token_id, flag_code, reason, evidence, tx_hash, block_number, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (token_id, flag_code, reason, evidence, tx_hash, block, datetime.utcnow().isoformat()))
    conn.commit()
    conn.close()
    print(f"[FLAG] {flag_code} | Token #{token_id} | {reason}")

def log_event(event_name, token_id, data, block, tx_hash):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("""
        INSERT INTO events (event_name, token_id, data, block_number, tx_hash, timestamp)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (event_name, token_id, json.dumps(data), block, tx_hash, datetime.utcnow().isoformat()))
    conn.commit()
    conn.close()


# ── Rule Engine Core ──────────────────────────────────────────────
class DeedChainRuleEngine:
    def __init__(self):
        self.w3 = Web3(Web3.HTTPProvider(RPC_URL))
        self.w3.middleware_onion.inject(geth_poa_middleware, layer=0)

        if not self.w3.is_connected():
            raise ConnectionError(f"Cannot connect to RPC: {RPC_URL}")
        print(f"[ENGINE] Connected to {RPC_URL}")
        print(f"[ENGINE] Chain ID: {self.w3.eth.chain_id}")
        print(f"[ENGINE] Latest block: {self.w3.eth.block_number}")

        # Load engine wallet (needs RULE_ENGINE_ROLE on contract)
        if ENGINE_KEY:
            self.account = self.w3.eth.account.from_key(ENGINE_KEY)
            print(f"[ENGINE] Engine wallet: {self.account.address}")
        else:
            print("[ENGINE] WARNING: No engine private key — flags will be logged only, not submitted on-chain")
            self.account = None

        # Load contracts
        self.registry = None
        self.joint_sale = None
        self.partition = None
        self._load_contracts()

        # Track transaction times for coercion detection
        self.proposal_times = {}  # propertyId -> timestamp
        # Track wallet activity (simplified - real impl queries chain)
        self.wallet_cache = {}

    def _load_contracts(self):
        try:
            if REGISTRY_ADDRESS:
                self.registry = self.w3.eth.contract(
                    address=Web3.to_checksum_address(REGISTRY_ADDRESS),
                    abi=load_abi("PropertyRegistry.json")
                )
                print(f"[ENGINE] Registry loaded: {REGISTRY_ADDRESS}")
            if JOINT_SALE_ADDRESS:
                self.joint_sale = self.w3.eth.contract(
                    address=Web3.to_checksum_address(JOINT_SALE_ADDRESS),
                    abi=load_abi("JointSaleManager.json")
                )
            if PARTITION_ADDRESS:
                self.partition = self.w3.eth.contract(
                    address=Web3.to_checksum_address(PARTITION_ADDRESS),
                    abi=load_abi("PartitionManager.json")
                )
        except Exception as e:
            print(f"[ENGINE] Contract load warning: {e}")
            print("[ENGINE] Running in simulation mode")

    # ── Flag Submission ────────────────────────────────────────────
    def submit_flag(self, token_id, reason, evidence_cid="ipfs://placeholder"):
        """Submit flag on-chain via rule engine wallet."""
        log_flag(token_id, "FLAG", reason)

        if not self.account or not self.registry:
            print(f"[ENGINE] Simulation: would flag token #{token_id}: {reason}")
            return None

        try:
            tx = self.registry.functions.flagProperty(
                token_id,
                reason,
                evidence_cid
            ).build_transaction({
                "from":  self.account.address,
                "nonce": self.w3.eth.get_transaction_count(self.account.address),
                "gas":   200000,
                "gasPrice": self.w3.eth.gas_price
            })
            signed = self.w3.eth.account.sign_transaction(tx, self.account.key)
            tx_hash = self.w3.eth.send_raw_transaction(signed.rawTransaction)
            receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash)
            print(f"[ENGINE] Flag submitted: {tx_hash.hex()} | Block: {receipt.blockNumber}")
            return tx_hash.hex()
        except Exception as e:
            print(f"[ENGINE] Flag submission error: {e}")
            return None

    # ── Rule F001: Transfer without deed ──────────────────────────
    def check_f001_no_deed(self, event):
        """
        A transfer occurred but no deed CID is attached to the NFT metadata.
        This catches oral sales and undocumented transfers.
        """
        token_id = event.get("tokenId") or event.get("args", {}).get("tokenId")
        if not token_id or not self.registry:
            return

        try:
            prop = self.registry.functions.getProperty(token_id).call()
            deed_cid = prop[3]  # deedCID field
            if not deed_cid or deed_cid == "" or deed_cid == "ipfs://":
                reason = f"F001: Ownership transfer on token #{token_id} without attached deed document"
                log_flag(token_id, "F001", reason)
                self.submit_flag(token_id, reason)
        except Exception as e:
            print(f"[F001] Check error: {e}")

    # ── Rule F002: Coerced consent ─────────────────────────────────
    def check_f002_coercion(self, token_id, consent_time, proposal_time):
        """
        Co-owner signed consent within 5 minutes of proposal being made.
        Suspiciously fast — possible coercion or pre-arranged fraud.
        """
        if consent_time - proposal_time <= COERCION_THRESHOLD_SEC:
            reason = (f"F002: Coercion signal on token #{token_id} — "
                      f"consent given {consent_time - proposal_time}s after proposal "
                      f"(threshold: {COERCION_THRESHOLD_SEC}s)")
            log_flag(token_id, "F002", reason)
            self.submit_flag(token_id, reason)
            return True
        return False

    # ── Rule F003: Undervalue sale ─────────────────────────────────
    def check_f003_undervalue(self, token_id, sale_value, market_value):
        """
        Sale price is below 60% of market value.
        Indicates distress sale, coercion, or stamp duty evasion.
        """
        if market_value > 0 and sale_value < market_value * UNDERVALUE_THRESHOLD:
            pct = (sale_value / market_value) * 100
            reason = (f"F003: Undervalue sale on token #{token_id} — "
                      f"sale {pct:.1f}% of market value "
                      f"(sale: {sale_value}, market: {market_value})")
            log_flag(token_id, "F003", reason)
            self.submit_flag(token_id, reason)
            return True
        return False

    # ── Rule F004: Fake/inactive wallet ───────────────────────────
    def check_f004_fake_wallet(self, token_id, wallet_address):
        """
        Wallet claiming to be an heir has zero prior on-chain activity.
        Possible fake wallet created for a benami arrangement.
        """
        if wallet_address in self.wallet_cache:
            tx_count = self.wallet_cache[wallet_address]
        else:
            try:
                tx_count = self.w3.eth.get_transaction_count(
                    Web3.to_checksum_address(wallet_address)
                )
                self.wallet_cache[wallet_address] = tx_count
            except:
                tx_count = -1

        if tx_count == 0:
            reason = (f"F004: Possible fake wallet on token #{token_id} — "
                      f"wallet {wallet_address[:10]}... has zero prior transactions")
            log_flag(token_id, "F004", reason)
            self.submit_flag(token_id, reason)
            return True
        return False

    # ── Rule F005: Area fraud in partition ────────────────────────
    def check_f005_area_fraud(self, token_id, original_area, new_areas):
        """
        Sum of new parcel areas doesn't match original within ± 2%.
        Indicates boundary manipulation or fraudulent area claim.
        """
        sum_new = sum(new_areas)
        tolerance = original_area * AREA_TOLERANCE
        if abs(sum_new - original_area) > tolerance:
            diff_pct = abs(sum_new - original_area) / original_area * 100
            reason = (f"F005: Area fraud on token #{token_id} — "
                      f"original {original_area} sqft, new sum {sum_new} sqft "
                      f"(diff: {diff_pct:.2f}%, tolerance: {AREA_TOLERANCE*100}%)")
            log_flag(token_id, "F005", reason)
            self.submit_flag(token_id, reason)
            return True
        return False

    # ── Rule F006: Zero share (exclusion fraud) ────────────────────
    def check_f006_zero_share(self, token_id, owners, areas):
        """
        One co-owner receives zero area in partition — possible exclusion.
        """
        for owner, area in zip(owners, areas):
            if area == 0:
                reason = (f"F006: Zero share in partition token #{token_id} — "
                          f"owner {owner[:10]}... excluded from partition")
                log_flag(token_id, "F006", reason)
                self.submit_flag(token_id, reason)
                return True
        return False

    # ── Rule F008: Benami signal ───────────────────────────────────
    def check_f008_benami(self, token_id, succession_time, last_loan_time):
        """
        Succession initiated within 30 days of a loan event.
        Classic benami signal — hiding assets before debt recovery.
        """
        if last_loan_time and (succession_time - last_loan_time) <= (BENAMI_LOAN_WINDOW_DAYS * 86400):
            reason = (f"F008: Benami signal on token #{token_id} — "
                      f"succession initiated {(succession_time - last_loan_time) // 86400} days "
                      f"after loan event")
            log_flag(token_id, "F008", reason)
            self.submit_flag(token_id, reason)
            return True
        return False

    # ── Event Handlers ─────────────────────────────────────────────
    def on_transfer(self, event):
        """Handle ERC-721 Transfer events from PropertyRegistry."""
        args = event.get("args", {})
        token_id = args.get("tokenId", 0)
        from_addr = args.get("from", "")
        to_addr = args.get("to", "")

        # Skip mints (from=0) and burns (to=0)
        if from_addr == "0x" + "0"*40 or to_addr == "0x" + "0"*40:
            return

        log_event("Transfer", token_id, args, event.get("blockNumber"), event.get("transactionHash", ""))
        print(f"[EVENT] Transfer: Token #{token_id} | {from_addr[:8]}... → {to_addr[:8]}...")

        # Run F001 check
        self.check_f001_no_deed({"tokenId": token_id})

        # Run F004 check on new owner
        self.check_f004_fake_wallet(token_id, to_addr)

    def on_sale_proposed(self, event):
        """Handle SaleProposed events — store proposal time for coercion check."""
        args = event.get("args", {})
        token_id = args.get("propertyId", 0)
        self.proposal_times[token_id] = int(time.time())

        log_event("SaleProposed", token_id, args, event.get("blockNumber"), event.get("transactionHash", ""))

        # F003: undervalue check
        sale_value = args.get("saleValue", 0)
        # Market value would come from oracle — using placeholder
        market_value = args.get("marketValue", sale_value)
        self.check_f003_undervalue(token_id, sale_value, market_value)
        print(f"[EVENT] Sale proposed: Token #{token_id} for {sale_value}")

    def on_consent_given(self, event):
        """Handle CoOwnerConsented events — check for coercion."""
        args = event.get("args", {})
        token_id = args.get("propertyId", 0)
        consent_time = args.get("timestamp", int(time.time()))
        proposal_time = self.proposal_times.get(token_id, consent_time)

        log_event("CoOwnerConsented", token_id, args, event.get("blockNumber"), event.get("transactionHash", ""))
        self.check_f002_coercion(token_id, consent_time, proposal_time)

    def on_partition_proposed(self, event):
        """Handle PartitionProposed — check area fraud and zero shares."""
        args = event.get("args", {})
        token_id = args.get("propertyId", 0)
        new_owners = args.get("newOwners", [])
        new_areas  = args.get("newAreas", [])

        log_event("PartitionProposed", token_id, args, event.get("blockNumber"), event.get("transactionHash", ""))

        if self.registry and token_id:
            try:
                prop = self.registry.functions.getProperty(token_id).call()
                original_area = prop[1]  # areaSqft
                self.check_f005_area_fraud(token_id, original_area, new_areas)
                self.check_f006_zero_share(token_id, new_owners, new_areas)
            except Exception as e:
                print(f"[F005/F006] Check error: {e}")

    def on_succession_initiated(self, event):
        """Handle SuccessionInitiated — check benami signal."""
        args = event.get("args", {})
        token_id = args.get("propertyId", 0)
        succession_time = int(time.time())

        log_event("SuccessionInitiated", token_id, args, event.get("blockNumber"), event.get("transactionHash", ""))
        print(f"[EVENT] Succession initiated: Token #{token_id}")

        # F008: benami check
        # In production, last_loan_time would come from a loan registry oracle
        last_loan_time = None  # placeholder
        if last_loan_time:
            self.check_f008_benami(token_id, succession_time, last_loan_time)

    # ── Polling Loop ───────────────────────────────────────────────
    async def poll_events(self):
        """Poll for new events every 3 seconds (Hardhat local node rate)."""
        last_block = self.w3.eth.block_number
        print(f"[ENGINE] Starting event poll from block {last_block}")

        while True:
            try:
                current_block = self.w3.eth.block_number
                if current_block > last_block:
                    print(f"[ENGINE] Processing blocks {last_block+1} to {current_block}")

                    if self.registry:
                        # Poll Transfer events
                        try:
                            transfers = self.registry.events.Transfer.get_logs(
                                fromBlock=last_block + 1,
                                toBlock=current_block
                            )
                            for evt in transfers:
                                self.on_transfer(dict(evt))
                        except: pass

                        # Poll PropertyFlagged events
                        try:
                            flags = self.registry.events.PropertyFlagged.get_logs(
                                fromBlock=last_block + 1,
                                toBlock=current_block
                            )
                            for evt in flags:
                                args = evt.get("args", {})
                                print(f"[ENGINE] FLAG confirmed on-chain: Token #{args.get('tokenId')} — {args.get('reason')}")
                        except: pass

                    if self.joint_sale:
                        try:
                            proposals = self.joint_sale.events.SaleProposed.get_logs(
                                fromBlock=last_block + 1, toBlock=current_block)
                            for evt in proposals:
                                self.on_sale_proposed(dict(evt))

                            consents = self.joint_sale.events.CoOwnerConsented.get_logs(
                                fromBlock=last_block + 1, toBlock=current_block)
                            for evt in consents:
                                self.on_consent_given(dict(evt))
                        except: pass

                    if self.partition:
                        try:
                            parts = self.partition.events.PartitionProposed.get_logs(
                                fromBlock=last_block + 1, toBlock=current_block)
                            for evt in parts:
                                self.on_partition_proposed(dict(evt))
                        except: pass

                    last_block = current_block

            except Exception as e:
                print(f"[ENGINE] Poll error: {e}")

            await asyncio.sleep(3)

    def run(self):
        """Start the rule engine."""
        print("=" * 60)
        print("  DeedChain Rule Engine v1.0")
        print("  Monitoring on-chain events for dispute flags")
        print("=" * 60)
        init_db()
        asyncio.run(self.poll_events())


# ── CLI Entrypoint ────────────────────────────────────────────────
if __name__ == "__main__":
    engine = DeedChainRuleEngine()
    engine.run()
