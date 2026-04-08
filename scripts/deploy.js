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

  // ── 5. Wire up roles ──────────────────────────────────────────
  console.log("\n5. Granting roles...");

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

  // Grant RULE_ENGINE_ROLE to deployer (will be replaced by rule engine wallet)
  await registry.grantRole(RULE_ENGINE_ROLE, deployer.address);
  console.log("   RULE_ENGINE_ROLE → Deployer (replace with engine wallet)");

  // ── 6. Export ABIs for rule engine and frontend ───────────────
  console.log("\n6. Exporting ABIs...");
  const contracts = [
    { name: "PropertyRegistry",  artifact: "PropertyRegistry" },
    { name: "InheritanceManager", artifact: "InheritanceManager" },
    { name: "JointSaleManager",   artifact: "JointSaleManager" },
    { name: "PartitionManager",   artifact: "PartitionManager" },
  ];

  for (const c of contracts) {
    const artifact = await hre.artifacts.readArtifact(c.artifact);
    fs.writeFileSync(
      `./abi/${c.name}.json`,
      JSON.stringify(artifact.abi, null, 2)
    );
    console.log(`   ABI exported: abi/${c.name}.json`);
  }

  // ── 7. Save deployment addresses ─────────────────────────────
  const addresses = {
    network: hre.network.name,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    contracts: {
      PropertyRegistry:    registryAddr,
      InheritanceManager:  inheritanceAddr,
      JointSaleManager:    jointSaleAddr,
      PartitionManager:    partitionAddr,
    }
  };

  fs.writeFileSync("./deployment.json", JSON.stringify(addresses, null, 2));
  console.log("\n7. Deployment saved to deployment.json");

  // ── Summary ───────────────────────────────────────────────────
  console.log("\n=== Deployment Complete ===");
  console.log("PropertyRegistry:   ", registryAddr);
  console.log("InheritanceManager: ", inheritanceAddr);
  console.log("JointSaleManager:   ", jointSaleAddr);
  console.log("PartitionManager:   ", partitionAddr);
  console.log("\nAdd these to your .env file:");
  console.log(`PROPERTY_REGISTRY_ADDRESS=${registryAddr}`);
  console.log(`INHERITANCE_ADDRESS=${inheritanceAddr}`);
  console.log(`JOINT_SALE_ADDRESS=${jointSaleAddr}`);
  console.log(`PARTITION_ADDRESS=${partitionAddr}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
