/** Hardhat local node (MetaMask “Hardhat” / chain id from `npx hardhat node`). */
export const HARDHAT_LOCAL_CHAIN_ID = 31337

/** Only this chain is supported for contract reads and writes. */
export const SUPPORTED_HARDHAT_CHAIN_IDS = new Set([HARDHAT_LOCAL_CHAIN_ID])

/**
 * @param {number | null | undefined} chainId
 */
export function isHardhatLocalChain(chainId) {
  return (
    chainId != null &&
    !Number.isNaN(chainId) &&
    SUPPORTED_HARDHAT_CHAIN_IDS.has(chainId)
  )
}

/**
 * @param {number | null | undefined} chainId
 */
export function formatNetworkLabel(chainId) {
  if (chainId == null || Number.isNaN(chainId)) return 'Unknown'
  if (chainId === HARDHAT_LOCAL_CHAIN_ID) {
    return `Hardhat Local · ${HARDHAT_LOCAL_CHAIN_ID}`
  }
  return `Other network · chain ${chainId}`
}
