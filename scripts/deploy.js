const hre = require("hardhat");
const fs = require("fs");

/**
 * DeedChain Deployment Script
 * Deploys all four contracts in order and wires up roles.
 *
 * Run:
 *   npx hardhat run scripts/deploy.js --network localhost
 *   npx hardhat run scripts/deploy.js --network mumbai
 */
async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log("\n=== DeedChain Deployment ===");
  console.log("Deploying with:", deployer.address);
  console.log("Balance:", hre.ethers.formatEther(await hre.ethers.provider.getBalance(deployer.address)), "ETH\n");

  // ── 1. Deploy PropertyRegistry ────────────────────────────────
  console.log("1. Deploying PropertyRegistry...");
  const PropertyRegistry = await hre.ethers.getContractFactory("PropertyRegistry");
  const registry = await PropertyRegistry.deploy();
  await registry.waitForDeployment();
  const registryAddr = await registry.getAddress();
  console.log("   PropertyRegistry:", registryAddr);

  // ── 2. Deploy InheritanceManager ──────────────────────────────
  console.log("2. Deploying InheritanceManager...");
  const InheritanceManager = await hre.ethers.getContractFactory("InheritanceManager");
  const inheritance = await InheritanceManager.deploy(registryAddr);
  await inheritance.waitForDeployment();
  const inheritanceAddr = await inheritance.getAddress();
  console.log("   InheritanceManager:", inheritanceAddr);

  // ── 3. Deploy JointSaleManager ────────────────────────────────
  console.log("3. Deploying JointSaleManager...");
  const JointSaleManager = await hre.ethers.getContractFactory("JointSaleManager");
  const jointSale = await JointSaleManager.deploy(registryAddr);
  await jointSale.waitForDeployment();
  const jointSaleAddr = await jointSale.getAddress();
  console.log("   JointSaleManager:", jointSaleAddr);

  // ── 4. Deploy PartitionManager ────────────────────────────────
  console.log("4. Deploying PartitionManager...");
  const PartitionManager = await hre.ethers.getContractFactory("PartitionManager");
  const partition = await PartitionManager.deploy(registryAddr);
  await partition.waitForDeployment();
  const partitionAddr = await partition.getAddress();
  console.log("   PartitionManager:", partitionAddr);

  // ── 5. LandMarketplace (buyLand / getLandPrice + ensureDemoLands) ─
  console.log("5. Deploying LandMarketplace...");
  const LandMarketplace = await hre.ethers.getContractFactory("LandMarketplace");
  const landMarket = await LandMarketplace.deploy(registryAddr, deployer.address);
  await landMarket.waitForDeployment();
  const landMarketAddr = await landMarket.getAddress();
  console.log("   LandMarketplace:", landMarketAddr);

  // ── 6. Wire up roles ──────────────────────────────────────────
  console.log("\n6. Granting roles...");

  const REGISTRAR_ROLE  = hre.ethers.keccak256(hre.ethers.toUtf8Bytes("REGISTRAR_ROLE"));
  const RULE_ENGINE_ROLE = hre.ethers.keccak256(hre.ethers.toUtf8Bytes("RULE_ENGINE_ROLE"));
  const SURVEYOR_ROLE   = hre.ethers.keccak256(hre.ethers.toUtf8Bytes("SURVEYOR_ROLE"));

  // Grant REGISTRAR_ROLE to manager contracts so they can call mintProperty, burnProperty etc
  await registry.grantRole(REGISTRAR_ROLE, inheritanceAddr);
  console.log("   REGISTRAR_ROLE → InheritanceManager");

  await registry.grantRole(REGISTRAR_ROLE, jointSaleAddr);
  console.log("   REGISTRAR_ROLE → JointSaleManager");

  await registry.grantRole(REGISTRAR_ROLE, partitionAddr);
  console.log("   REGISTRAR_ROLE → PartitionManager");

  await registry.grantRole(REGISTRAR_ROLE, landMarketAddr);
  console.log("   REGISTRAR_ROLE → LandMarketplace (ensureDemoLands mint + registrar approval)");

  // Grant RULE_ENGINE_ROLE to deployer (will be replaced by rule engine wallet)
  await registry.grantRole(RULE_ENGINE_ROLE, deployer.address);
  console.log("   RULE_ENGINE_ROLE → Deployer (replace with engine wallet)");

  // ── 7. On-chain demo parcels (token 1 & 2), prices, marketplace approval ──
  console.log("\n7. Ensuring demo lands via LandMarketplace.ensureDemoLands()...");
  await (await landMarket.ensureDemoLands()).wait();
  console.log("   Token 1 @ 2.5 ETH, token 2 @ 1.8 ETH (minted to demoSeller = deployer if missing)");

  // ── 8. Export ABIs for rule engine and frontend ───────────────
  console.log("\n8. Exporting ABIs...");
  fs.mkdirSync("abi", { recursive: true });
  const contracts = [
    { name: "PropertyRegistry",  artifact: "PropertyRegistry" },
    { name: "InheritanceManager", artifact: "InheritanceManager" },
    { name: "JointSaleManager",   artifact: "JointSaleManager" },
    { name: "PartitionManager",   artifact: "PartitionManager" },
    { name: "LandMarketplace",    artifact: "LandMarketplace" },
  ];

  for (const c of contracts) {
    const artifact = await hre.artifacts.readArtifact(c.artifact);
    fs.writeFileSync(
      `./abi/${c.name}.json`,
      JSON.stringify(artifact.abi, null, 2)
    );
    console.log(`   ABI exported: abi/${c.name}.json`);
  }

  fs.mkdirSync("engine/abi", { recursive: true });
  const lmAbi = await hre.artifacts.readArtifact("LandMarketplace");
  fs.writeFileSync(
    "./engine/abi/landMarketplace.json",
    JSON.stringify(lmAbi.abi, null, 2)
  );
  console.log("   ABI exported: engine/abi/landMarketplace.json (for Vite @engine import)");

  // ── 9. Save deployment addresses ─────────────────────────────
  const addresses = {
    network: hre.network.name,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    contracts: {
      PropertyRegistry:    registryAddr,
      InheritanceManager:  inheritanceAddr,
      JointSaleManager:    jointSaleAddr,
      PartitionManager:    partitionAddr,
      LandMarketplace:     landMarketAddr,
    }
  };

  fs.writeFileSync("./deployment.json", JSON.stringify(addresses, null, 2));
  console.log("\n9. Deployment saved to deployment.json");

  const localhostDir = "contracts/deployments/localhost";
  fs.mkdirSync(localhostDir, { recursive: true });
  const localhostPath = `${localhostDir}/deployment.json`;
  const localhostPayload = {
    ...addresses,
    network: "localhost",
  };
  fs.writeFileSync(localhostPath, JSON.stringify(localhostPayload, null, 2));
  console.log("   Also saved:", localhostPath);

  const fePublicDir = "frontend/public/contracts/deployments/localhost";
  fs.mkdirSync(fePublicDir, { recursive: true });
  const fePublic = `${fePublicDir}/deployment.json`;
  fs.writeFileSync(fePublic, JSON.stringify(localhostPayload, null, 2));
  console.log("   Frontend fetch copy:", fePublic);

  // ── Summary ───────────────────────────────────────────────────
  console.log("\n=== Deployment Complete ===");
  console.log("PropertyRegistry:   ", registryAddr);
  console.log("InheritanceManager: ", inheritanceAddr);
  console.log("JointSaleManager:   ", jointSaleAddr);
  console.log("PartitionManager:   ", partitionAddr);
  console.log("LandMarketplace:    ", landMarketAddr);
  console.log("\nAdd these to your .env file:");
  console.log(`PROPERTY_REGISTRY_ADDRESS=${registryAddr}`);
  console.log(`INHERITANCE_ADDRESS=${inheritanceAddr}`);
  console.log(`JOINT_SALE_ADDRESS=${jointSaleAddr}`);
  console.log(`PARTITION_ADDRESS=${partitionAddr}`);
  console.log(`LAND_MARKETPLACE_ADDRESS=${landMarketAddr}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
