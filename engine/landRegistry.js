/**
 * Land marketplace helpers (browser-safe; used by the React app via Vite).
 * buyLand / getLandPrice live on LandMarketplace, not PropertyRegistry.
 */

import { Contract } from 'ethers'
import marketplaceAbi from './abi/landMarketplace.json'

/**
 * @param {import('ethers').Signer} signer
 * @param {string} marketplaceAddress
 */
export function getLandRegistry(signer, marketplaceAddress) {
  if (!marketplaceAddress) {
    throw new Error('marketplaceAddress is required')
  }
  const contract = new Contract(marketplaceAddress, marketplaceAbi, signer)

  return {
    async getLandPrice(landId) {
      return contract.getLandPrice(landId)
    },

    async buyLand(landId, opts) {
      const value = opts?.value ?? 0n
      const tx = await contract.buyLand(landId, { value })
      await tx.wait()
      return tx
    },

    async sellLand(landId) {
      const tx = await contract.sellLand(landId)
      await tx.wait()
      return tx
    },

    async ensureDemoLands() {
      const tx = await contract.ensureDemoLands()
      await tx.wait()
      return tx
    },
  }
}
