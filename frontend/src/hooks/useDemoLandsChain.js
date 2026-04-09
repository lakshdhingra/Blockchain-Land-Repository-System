import { BrowserProvider } from 'ethers'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DEMO_PARCELS } from '../constants/demoLands'
import {
  getLandMarketplaceAddress,
  getPropertyRegistryAddress,
} from '../config/hardhatDeployment.js'
import * as landService from '../services/landService'

function formatError(err) {
  return err?.shortMessage || err?.message || String(err)
}

const defaultEntry = () => ({
  loading: true,
  exists: false,
  owner: null,
  priceWei: 0n,
  priceLabel: '—',
  error: null,
})

const settledNotConfigured = () => ({
  loading: false,
  exists: false,
  owner: null,
  priceWei: 0n,
  priceLabel: '—',
  error: 'Contract addresses not configured',
})

const settledReadError = (message) => ({
  loading: false,
  exists: false,
  owner: null,
  priceWei: 0n,
  priceLabel: '—',
  error: message,
})

const WRONG_NETWORK_MSG = 'Switch to Hardhat network'

/**
 * Read-only: refreshes ownerOf + getLandPrice on Hardhat (31337) only.
 *
 * @param {{ deploymentEpoch?: number }} opts
 */
export function useDemoLandsChain({
  address,
  isHardhatLocal,
  hasProvider,
  chainId,
  initialized,
  setInitialized,
  deploymentEpoch = 0,
}) {
  const configured = Boolean(
    getLandMarketplaceAddress() && getPropertyRegistryAddress(),
  )
  const [byTokenId, setByTokenId] = useState({})
  const [bootstrapPending, setBootstrapPending] = useState(false)
  const [bootstrapError, setBootstrapError] = useState(null)
  const initRunRef = useRef(false)

  useEffect(() => {
    setInitialized(false)
  }, [chainId, setInitialized])

  const loadChain = useCallback(async () => {
    if (!hasProvider) return

    if (!configured) {
      setByTokenId((prev) => {
        const next = { ...prev }
        for (const { tokenId } of DEMO_PARCELS) {
          next[tokenId] = settledNotConfigured()
        }
        return next
      })
      return
    }

    if (!isHardhatLocal) {
      setByTokenId((prev) => {
        const next = { ...prev }
        for (const { tokenId } of DEMO_PARCELS) {
          next[tokenId] = settledReadError(WRONG_NETWORK_MSG)
        }
        return next
      })
      return
    }

    setByTokenId((prev) => {
      const next = { ...prev }
      for (const { tokenId } of DEMO_PARCELS) {
        next[tokenId] = { ...defaultEntry(), loading: true }
      }
      return next
    })

    try {
      let provider
      try {
        provider = new BrowserProvider(window.ethereum)
      } catch (e) {
        const msg = formatError(e)
        setByTokenId((prev) => {
          const next = { ...prev }
          for (const { tokenId } of DEMO_PARCELS) {
            next[tokenId] = settledReadError(msg)
          }
          return next
        })
        return
      }

      const results = await Promise.all(
        DEMO_PARCELS.map(async ({ tokenId }) => {
          try {
            const s = await landService.fetchLandListingState(provider, tokenId)
            return [tokenId, { loading: false, error: null, ...s }]
          } catch (e) {
            return [
              tokenId,
              {
                ...settledReadError(formatError(e)),
              },
            ]
          }
        }),
      )
      setByTokenId((prev) => {
        const next = { ...prev }
        for (const [tokenId, row] of results) {
          next[tokenId] = row
        }
        return next
      })
    } catch (e) {
      const msg = formatError(e)
      setByTokenId((prev) => {
        const next = { ...prev }
        for (const { tokenId } of DEMO_PARCELS) {
          next[tokenId] = settledReadError(msg)
        }
        return next
      })
    }
  }, [hasProvider, configured, isHardhatLocal, deploymentEpoch])

  useEffect(() => {
    if (!hasProvider || !configured) return
    void loadChain()
  }, [hasProvider, configured, loadChain, chainId, deploymentEpoch])

  const runInitializeDemoLands = useCallback(async () => {
    if (initialized || initRunRef.current) {
      return
    }
    if (!hasProvider || !configured) {
      window.alert(
        'Load contract addresses from /contracts/deployments/localhost/deployment.json (run Hardhat deploy).',
      )
      return
    }
    if (!address) {
      window.alert('Connect your wallet first.')
      return
    }
    if (!isHardhatLocal) {
      window.alert(WRONG_NETWORK_MSG)
      return
    }

    setBootstrapError(null)
    initRunRef.current = true
    setBootstrapPending(true)
    try {
      const provider = new BrowserProvider(window.ethereum)

      let ready = false
      try {
        ready = await landService.isDemoLandsReady(provider)
      } catch {
        ready = false
      }

      if (ready) {
        await loadChain()
        setInitialized(true)
        return
      }

      const signer = await provider.getSigner()
      await landService.submitEnsureDemoLands(signer)
      await loadChain()
      setInitialized(true)
    } catch (e) {
      setBootstrapError(formatError(e))
      await loadChain()
    } finally {
      initRunRef.current = false
      setBootstrapPending(false)
    }
  }, [
    initialized,
    setInitialized,
    address,
    isHardhatLocal,
    hasProvider,
    configured,
    loadChain,
  ])

  return {
    byTokenId,
    bootstrapPending,
    bootstrapError,
    refreshChain: loadChain,
    runInitializeDemoLands,
  }
}
