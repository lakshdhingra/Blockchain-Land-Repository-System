const hre = require("hardhat");
const fs = require("fs");

/**
 * DeedChain Seed Script
 * Creates 10 mock properties with realistic data.
 * Seeds 3 anomalies that will trigger the rule engine.
 *
 * Run AFTER deploy:
 *   npx hardhat run scripts/seedData.js --network localhost
 */
async function main() {
  const [deployer, heir1, heir2, heir3, buyer, badActor] = await hre.ethers.getSigners();
  const deployment = JSON.parse(fs.readFileSync("./deployment.json"));
  const addresses = deployment.contracts;

  const registry = await hre.ethers.getContractAt("PropertyRegistry", addresses.PropertyRegistry);
  const inheritance = await hre.ethers.getContractAt("InheritanceManager", addresses.InheritanceManager);
  const jointSale = await hre.ethers.getContractAt("JointSaleManager", addresses.JointSaleManager);
  const partition = await hre.ethers.getContractAt("PartitionManager", addresses.PartitionManager);

  console.log("\n=== Seeding DeedChain Demo Data ===\n");

  // ── Clean Properties (no flags) ───────────────────────────────
  console.log("Minting 7 clean properties...");

  const cleanProps = [
    { survey: "DL-2024-00100", area: 2400, owner: deployer, type: "sale" },
    { survey: "DL-2024-00101", area: 1800, owner: heir1,    type: "sale" },
    { survey: "DL-2024-00102", area: 3200, owner: heir2,    type: "inheritance" },
    { survey: "DL-2024-00103", area: 1500, owner: heir3,    type: "sale" },
    { survey: "DL-2024-00104", area: 5000, owner: deployer, type: "partition" },
    { survey: "DL-2024-00105", area: 2100, owner: heir1,    type: "sale" },
    { survey: "DL-2024-00106", area: 4500, owner: heir2,    type: "inheritance" },
  ];

  const tokenIds = [];
  for (const p of cleanProps) {
    const tx = await registry.mintProperty(
      p.owner.address,
      p.survey,
      p.area,
      `ipfs://QmBoundary${p.survey.replace(/-/g, "")}`,  // mock IPFS CID
      `ipfs://QmDeed${p.survey.replace(/-/g, "")}`,
      `ipfs://QmMeta${p.survey.replace(/-/g, "")}`,
      0,       // no parent
      p.type
    );
    const receipt = await tx.wait();
    const event = receipt.logs.find(l => {
      try { return registry.interface.parseLog(l)?.name === "PropertyMinted"; }
      catch { return false; }
    });
    const tokenId = event ? registry.interface.parseLog(event).args.tokenId : null;
    tokenIds.push(Number(tokenId));
    console.log(`  ✓ Token #${tokenId} | ${p.survey} | ${p.area} sqft | Owner: ${p.owner.address.slice(0,8)}...`);
  }

  // ── Anomaly 1: Transfer without deed (F001) ───────────────────
  console.log("\nSeeding Anomaly 1: Transfer without deed (F001)...");
  const tx1 = await registry.mintProperty(
    deployer.address,
    "DL-2024-00200",
    1200,
    `ipfs://QmBoundaryDL202400200`,
    "",   // ← NO DEED CID — triggers F001
    `ipfs://QmMetaDL202400200`,
    0,
    "sale"
  );
  const r1 = await tx1.wait();
  console.log("  ✓ Token minted with empty deed CID — rule engine should flag F001");

  // ── Anomaly 2: Undervalue joint sale (F003) ───────────────────
  console.log("\nSeeding Anomaly 2: Undervalue sale proposal (F003)...");
  const token8 = tokenIds[4]; // DL-2024-00104 owned by deployer
  await jointSale.proposeSale(
    token8,
    buyer.address,
    hre.ethers.parseEther("10"),    // sale value: 10 ETH
    hre.ethers.parseEther("100"),   // market value: 100 ETH — 10% of market = UNDERVALUE
    [deployer.address],
    `ipfs://QmDeedSaleDL202400104`
  );
  console.log(`  ✓ Joint sale proposed at 10% of market value — rule engine should flag F003`);

  // ── Anomaly 3: Partition area fraud (F005) ────────────────────
  console.log("\nSeeding Anomaly 3: Partition with area mismatch (F005)...");
  const token9 = tokenIds[6]; // DL-2024-00106, 4500 sqft
  await partition.proposePartition(
    token9,
    [heir1.address, heir2.address],
    [2000, 2000],  // ← sum = 4000, original = 4500 — 500 sqft missing (F005)
    [
      `ipfs://QmBoundaryChild1`,
      `ipfs://QmBoundaryChild2`
    ]
  );
  console.log(`  ✓ Partition proposed: 4000 sqft from 4500 sqft original — rule engine should flag F005`);

  // ── Succession Demo ────────────────────────────────────────────
  console.log("\nSeeding succession event...");
  const token10 = tokenIds[1]; // heir1's property
  await inheritance.initiateSuccession(
    token10,
    `ipfs://QmDeathCertHash001`
  );
  console.log(`  ✓ Succession initiated on Token #${token10} — 90-day notice window open`);

  // Confirm heirs (33.33% each, rounded to basis points)
  await inheritance.confirmHeirs(
    token10,
    [heir1.address, heir2.address, heir3.address],
    [3334, 3333, 3333]  // sums to 10000
  );
  console.log(`  ✓ Heirs confirmed: ${heir1.address.slice(0,8)}... (33.34%), ${heir2.address.slice(0,8)}... (33.33%), ${heir3.address.slice(0,8)}... (33.33%)`);

  // ── Summary ───────────────────────────────────────────────────
  const summary = {
    seededAt: new Date().toISOString(),
    cleanProperties: tokenIds,
    anomalies: [
      { type: "F001 - No deed", description: "Transfer without deed document" },
      { type: "F003 - Undervalue", description: "Sale at 10% of market value", tokenId: token8 },
      { type: "F005 - Area fraud", description: "Partition 4000 from 4500 sqft", tokenId: token9 }
    ],
    successionDemo: { tokenId: token10, heirs: [heir1.address, heir2.address, heir3.address] }
  };

  fs.writeFileSync("./seed-summary.json", JSON.stringify(summary, null, 2));

  console.log("\n=== Seed Complete ===");
  console.log(`${tokenIds.length + 3} properties created`);
  console.log("3 anomalies seeded for rule engine demo");
  console.log("1 succession event active");
  console.log("\nStart rule engine: python3 engine/rule_engine.py");
  console.log("View flags DB:     sqlite3 engine/flags.db 'SELECT * FROM flags;'");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
