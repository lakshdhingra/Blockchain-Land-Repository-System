/**
 * Contract addresses come from /contracts/deployments/localhost/deployment.json (fetched at runtime).
 * Optional Vite env vars override if the file is missing.
 */
export {
  loadHardhatLocalhostDeployment,
  getPropertyRegistryAddress,
  getLandMarketplaceAddress,
  getPartitionManagerAddress,
  getHardhatDeploymentLoadError,
  hasAttemptedHardhatDeploymentLoad,
} from './config/hardhatDeployment.js'
