/**
 * Loads Hardhat localhost addresses from the file served at
 * /contracts/deployments/localhost/deployment.json (see frontend/public/...).
 * Populated by `npx hardhat run scripts/deploy.js --network localhost`.
 */

const DEPLOYMENT_URL = '/contracts/deployments/localhost/deployment.json'

const state = {
  network: '',
  contracts: {
    PropertyRegistry: '',
    LandMarketplace: '',
    PartitionManager: '',
  },
  loadError: null,
  loadAttempted: false,
}

/**
 * @returns {Promise<void>}
 */
export async function loadHardhatLocalhostDeployment() {
  state.loadAttempted = true
  state.loadError = null
  try {
    const res = await fetch(DEPLOYMENT_URL, { cache: 'no-store' })
    if (!res.ok) {
      throw new Error(`Failed to load ${DEPLOYMENT_URL} (${res.status})`)
    }
    const json = await res.json()
    state.network = json.network || ''
    state.contracts = {
      PropertyRegistry: json.contracts?.PropertyRegistry || '',
      LandMarketplace: json.contracts?.LandMarketplace || '',
      PartitionManager: json.contracts?.PartitionManager || '',
    }
  } catch (e) {
    state.loadError = e?.message ? String(e.message) : String(e)
    state.contracts = {
      PropertyRegistry: '',
      LandMarketplace: '',
      PartitionManager: '',
    }
  }
}

export function getHardhatDeploymentLoadError() {
  return state.loadError
}

export function hasAttemptedHardhatDeploymentLoad() {
  return state.loadAttempted
}

/** Fetched localhost file first, then optional Vite env (no bundled root deployment.json). */
export function getPropertyRegistryAddress() {
  return (
    state.contracts.PropertyRegistry ||
    import.meta.env.VITE_PROPERTY_REGISTRY_ADDRESS ||
    ''
  )
}

export function getLandMarketplaceAddress() {
  return (
    state.contracts.LandMarketplace ||
    import.meta.env.VITE_LAND_MARKETPLACE_ADDRESS ||
    ''
  )
}

export function getPartitionManagerAddress() {
  return (
    state.contracts.PartitionManager ||
    import.meta.env.VITE_PARTITION_MANAGER_ADDRESS ||
    ''
  )
}
