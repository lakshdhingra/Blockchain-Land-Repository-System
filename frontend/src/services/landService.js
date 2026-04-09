/**
 * Land buy/sell via LandMarketplace + registry checks on PropertyRegistry.
 * Hardhat local (chain id 31337) only.
 */

import { Contract, formatEther } from 'ethers'
import marketplaceAbi from '@engine/abi/landMarketplace.json'
import listingChecksAbi from '../abi/erc721ListingChecks.json'
import { getLandRegistry } from '@engine/landRegistry.js'
import { HARDHAT_LOCAL_CHAIN_ID } from '../constants/networks'
import {
  getLandMarketplaceAddress,
  getPropertyRegistryAddress,
} from '../config/hardhatDeployment.js'
import { DEMO_PARCELS } from '../constants/demoLands'

/**
 * @param {import('ethers').Signer | import('ethers').Provider} signerOrProvider
 */
export async function assertHardhatChain(signerOrProvider) {
  const provider =
    signerOrProvider && 'provider' in signerOrProvider && signerOrProvider.provider
      ? signerOrProvider.provider
      : signerOrProvider
  if (!provider) {
    throw new Error('Switch to Hardhat network')
  }
  const net = await provider.getNetwork()
  if (Number(net.chainId) !== HARDHAT_LOCAL_CHAIN_ID) {
    throw new Error('Switch to Hardhat network')
  }
}

function ensureMarketplace() {
  if (!getLandMarketplaceAddress()) {
    throw new Error(
      'LandMarketplace address missing. Run deploy to contracts/deployments/localhost/deployment.json and refresh.',
    )
  }
}

function ensureRegistry() {
  if (!getPropertyRegistryAddress()) {
    throw new Error('PropertyRegistry address missing.')
  }
}

/**
 * @param {import('ethers').Provider} provider
 */
export async function isDemoLandsReady(provider) {
  try {
    await assertHardhatChain(provider)
  } catch {
    return false
  }
  const regAddr = getPropertyRegistryAddress()
  const mktAddr = getLandMarketplaceAddress()
  if (!regAddr || !mktAddr) {
    return false
  }
  try {
    const registry = new Contract(regAddr, listingChecksAbi, provider)
    const market = new Contract(mktAddr, marketplaceAbi, provider)
    for (const { tokenId } of DEMO_PARCELS) {
      const id = BigInt(tokenId)
      let owner
      try {
        owner = await registry.ownerOf(id)
      } catch {
        return false
      }
      if (!owner) return false
      let priceWei
      try {
        priceWei = await market.getLandPrice(id)
      } catch {
        return false
      }
      if (priceWei === 0n) return false
      let getApprovedAddr
      let approvedForAll
      try {
        getApprovedAddr = await registry.getApproved(id)
        approvedForAll = await registry.isApprovedForAll(owner, mktAddr)
      } catch {
        return false
      }
      const singleOk = getApprovedAddr.toLowerCase() === mktAddr.toLowerCase()
      if (!singleOk && !approvedForAll) return false
    }
    return true
  } catch {
    return false
  }
}

/**
 * @param {import('ethers').Signer} signer
 */
export async function submitEnsureDemoLands(signer) {
  await assertHardhatChain(signer)
  ensureMarketplace()
  ensureRegistry()
  await getLandRegistry(signer, getLandMarketplaceAddress()).ensureDemoLands()
}

/**
 * @param {import('ethers').Provider} provider
 * @param {bigint | number} landId
 */
export async function fetchLandListingState(provider, landId) {
  const landIdBn = typeof landId === 'bigint' ? landId : BigInt(landId)
  const empty = () => ({
    exists: false,
    owner: null,
    priceWei: 0n,
    priceLabel: '—',
  })

  try {
    await assertHardhatChain(provider)
  } catch {
    return empty()
  }

  const regAddr = getPropertyRegistryAddress()
  const mktAddr = getLandMarketplaceAddress()
  if (!regAddr || !mktAddr) {
    return empty()
  }

  try {
    const registry = new Contract(regAddr, listingChecksAbi, provider)
    const market = new Contract(mktAddr, marketplaceAbi, provider)

    let owner = null
    let exists = false
    try {
      owner = await registry.ownerOf(landIdBn)
      exists = Boolean(owner)
    } catch {
      exists = false
      owner = null
    }

    let priceWei = 0n
    try {
      priceWei = await market.getLandPrice(landIdBn)
    } catch {
      priceWei = 0n
    }

    let priceLabel = '—'
    try {
      priceLabel = formatEther(priceWei)
    } catch {
      priceLabel = '—'
    }

    return {
      exists,
      owner,
      priceWei,
      priceLabel,
    }
  } catch {
    return empty()
  }
}

/**
 * @param {import('ethers').Signer} signer
 * @param {bigint | number} landId
 */
export async function buyLand(signer, landId) {
  await assertHardhatChain(signer)
  ensureMarketplace()
  ensureRegistry()

  const regAddr = getPropertyRegistryAddress()
  const mktAddr = getLandMarketplaceAddress()

  const buyer = await signer.getAddress()
  const idStr = String(landId)
  const landIdBn = typeof landId === 'bigint' ? landId : BigInt(landId)

  const registry = new Contract(regAddr, listingChecksAbi, signer)

  let onChainOwner
  try {
    onChainOwner = await registry.ownerOf(landIdBn)
  } catch (e) {
    console.error('[buyLand] ownerOf reverted (token may not exist):', e)
    throw new Error(
      'Land does not exist on PropertyRegistry (ownerOf reverted). Check landId and deployment.',
    )
  }

  const getApprovedAddr = await registry.getApproved(landIdBn)
  const approvedForAll = await registry.isApprovedForAll(
    onChainOwner,
    mktAddr,
  )

  const market = getLandRegistry(signer, mktAddr)
  const priceWei = await market.getLandPrice(landIdBn)
  const forSale = priceWei > 0n

  console.log('[buyLand] --- preflight ---')
  console.log('[buyLand] landId:', idStr)
  console.log('[buyLand] buyer (will be msg.sender):', buyer)
  console.log('[buyLand] current owner (ownerOf):', onChainOwner)
  console.log('[buyLand] land marked for sale (getLandPrice > 0):', forSale)
  console.log('[buyLand] land price from contract (wei):', priceWei.toString())
  console.log('[buyLand] land price from contract (ETH):', formatEther(priceWei))
  console.log('[buyLand] msg.value to send (wei, must match price):', priceWei.toString())
  console.log('[buyLand] PropertyRegistry.getApproved(landId):', getApprovedAddr)
  console.log(
    '[buyLand] PropertyRegistry.isApprovedForAll(owner, marketplace):',
    approvedForAll,
  )
  console.log('[buyLand] marketplace address:', mktAddr)
  console.log(
    '[buyLand] single-token approval OK:',
    getApprovedAddr.toLowerCase() === mktAddr.toLowerCase(),
  )

  if (onChainOwner.toLowerCase() === buyer.toLowerCase()) {
    const msg =
      'You are the current NFT owner; use another account to buy or transfer first.'
    console.warn('[buyLand] blocked:', msg)
    throw new Error(msg)
  }

  if (!forSale) {
    throw new Error(
      'Land is not for sale (getLandPrice is 0). Click “Initialize Demo Lands” first, or the seller must setLandPrice on LandMarketplace.',
    )
  }

  if (
    getApprovedAddr.toLowerCase() !== mktAddr.toLowerCase() &&
    !approvedForAll
  ) {
    throw new Error(
      'Seller has not approved the marketplace. Owner must call PropertyRegistry.approve("' +
        mktAddr +
        '", ' +
        idStr +
        ') or setApprovalForAll. Re-run deploy or approve manually.',
    )
  }

  const marketRead = new Contract(mktAddr, marketplaceAbi, signer)
  try {
    await marketRead.buyLand.staticCall(landIdBn, { value: priceWei })
    console.log('[buyLand] staticCall simulation succeeded')
  } catch (simErr) {
    console.error('[buyLand] staticCall simulation failed:', simErr)
    throw simErr
  }

  return market.buyLand(landIdBn, { value: priceWei })
}

/**
 * @param {import('ethers').Signer} signer
 * @param {bigint | number} landId
 */
export async function sellLand(signer, landId) {
  await assertHardhatChain(signer)
  ensureMarketplace()
  return getLandRegistry(signer, getLandMarketplaceAddress()).sellLand(landId)
}
